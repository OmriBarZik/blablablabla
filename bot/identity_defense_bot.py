#!/usr/bin/env python3
"""Identity Defense autoplayer (Semperis booth game, Reversim Summit 26).

Plays rounds back-to-back for a fixed duration using an in-page autopilot
(autopilot.js). The game itself submits each finished round's score, exactly
as it does for a human player.

Usage:
  # Safe local test: no real account, score/register/recover calls are mocked.
  python bot/identity_defense_bot.py --dry-run --minutes 10

  # Real run (register once on your phone first, then use the same email+nickname):
  IDG_EMAIL=you@example.com IDG_NICKNAME=yournick \
      python bot/identity_defense_bot.py --minutes 240
"""
from __future__ import annotations

import argparse
import csv
import json
import logging
import os
import re
import signal
import sys
import time
import uuid
from datetime import datetime
from pathlib import Path

from playwright.sync_api import Error as PWError
from playwright.sync_api import Page, sync_playwright

GAME_URL = "https://semperis-identity-defense.azurewebsites.net/?play"
HERE = Path(__file__).resolve().parent
AUTOPILOT_JS = (HERE / "autopilot.js").read_text()

# Expose the per-round game state object: `let f={t:0,last:0,raf:0,running:!0,hero:`
STATE_RE = re.compile(r"let (\w+)=\{t:0,last:0,raf:0,running:!0,hero:")

log = logging.getLogger("idg")
_stop = False


def _on_signal(signum, _frame):
    global _stop
    log.warning("signal %s received: finishing current round then stopping", signum)
    _stop = True


# --------------------------------------------------------------------------- setup

def patch_bundle(route):
    """Fetch the game bundle and expose its state object on window.__idgState."""
    resp = route.fetch()
    body = resp.text()
    patched, n = STATE_RE.subn(
        lambda m: f"let {m.group(1)}=window.__idgState={{t:0,last:0,raf:0,running:!0,hero:", body)
    if n != 1:
        log.error("bundle patch matched %d times (game was probably redeployed); autopilot cannot see state", n)
    else:
        patched = "window.__idgPatched=true;\n" + patched
    route.fulfill(response=resp, body=patched, headers={**resp.headers, "cache-control": "no-store"})


def install_dry_run_mocks(page: Page, state: dict):
    def profile(route):
        nick = "dryrun"
        try:
            nick = (route.request.post_data_json or {}).get("nickname") or nick
        except Exception:
            pass
        route.fulfill(json={"playerId": "dryrun-" + uuid.uuid4().hex[:12], "nickname": nick})

    def scores(route):
        body = route.request.post_data_json or {}
        sc = int(body.get("score", 0))
        state["best"] = max(state.get("best", 0), sc)
        route.fulfill(json={"roundScore": sc, "best": state["best"], "rank": None})

    page.route("**/api/register", profile)
    page.route("**/api/recover", profile)
    page.route("**/api/scores", scores)


def new_page(ctx, args, mock_state) -> Page:
    page = ctx.new_page()
    page.route(re.compile(r".*/assets/main-[^/]*\.js(\?.*)?$"), patch_bundle)
    if args.dry_run:
        install_dry_run_mocks(page, mock_state)
    page.on("crash", lambda: log.error("page crashed"))
    page.on("pageerror", lambda e: log.debug("pageerror: %s", e))
    page.set_default_timeout(15_000)
    page.goto(GAME_URL, wait_until="domcontentloaded", timeout=45_000)
    return page


# ------------------------------------------------------------------------ screens

def active_screen(page: Page) -> str:
    return page.evaluate(
        """() => {
        if (document.getElementById('gameScreen')) return 'game';
        if (document.getElementById('countScreen')) return 'countdown';
        const on = document.querySelector('section.screen.on');
        if (!on) return document.body.innerText.includes('phones only') ? 'desktop-block' : 'none';
        if (on.id === 'introScreen') return 'intro';
        if (on.querySelector('#btnAgain')) return 'end';
        if (on.querySelector('#btnStart')) return 'start';
        if (on.querySelector('#rEmail')) return 'recover';
        if (on.querySelector('#fNickname')) return 'register-form';
        return 'unknown';
    }"""
    )


def click_in_active(page: Page, text: str):
    page.locator("section.screen.on button", has_text=text).first.click()


def handle_intro(page: Page, args):
    btn = page.locator("#introScreen button.cta").first
    if page.locator("#introScreen .signedin").count():
        btn.click()
    elif args.dry_run or (args.email and args.nickname):
        page.locator("#introScreen button.linkbtn", has_text="Already registered").click()
    else:
        raise SystemExit(
            "No saved profile. Register once on your phone, then pass IDG_EMAIL and IDG_NICKNAME "
            "(or --email/--nickname) so the bot can find your entry."
        )


def handle_recover(page: Page, args):
    email = args.email or "dryrun@example.com"
    nick = args.nickname or "dryrun"
    page.fill("#rEmail", email)
    page.fill("#rNickname", nick)
    page.locator("section.screen.on button.cta").first.click()
    time.sleep(2)
    err = page.locator("section.screen.on .formerr")
    if err.count():
        raise SystemExit(f"Recover failed: {err.inner_text()}")


def read_rank_line(page: Page, wait_s: float = 12) -> str:
    end = time.time() + wait_s
    txt = ""
    while time.time() < end:
        try:
            txt = page.locator("#rankLine").inner_text().strip()
        except PWError:
            txt = ""
        if txt and txt != "Saving...":
            return txt
        time.sleep(0.5)
    return txt


# --------------------------------------------------------------------------- main

def run(args) -> int:
    logs = Path(args.out).resolve()
    (logs / "screenshots").mkdir(parents=True, exist_ok=True)
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    logging.basicConfig(
        level=logging.DEBUG if args.verbose else logging.INFO,
        format="%(asctime)s %(levelname)s %(message)s",
        handlers=[logging.StreamHandler(sys.stdout), logging.FileHandler(logs / f"run-{stamp}.log")],
    )
    signal.signal(signal.SIGINT, _on_signal)
    signal.signal(signal.SIGTERM, _on_signal)

    csv_path = logs / "rounds.csv"
    new_csv = not csv_path.exists()
    csv_f = open(csv_path, "a", newline="")
    writer = csv.writer(csv_f)
    if new_csv:
        writer.writerow(["time", "mode", "round", "score", "accuracy", "blocked", "leaked",
                         "own_goals", "lives_left", "rank_line"])

    started = time.time()
    deadline = started + args.minutes * 60
    hard_deadline = deadline + 4 * 60  # a round is 2 min + countdown + save
    rounds = 0
    best = 0
    mock_state: dict = {}
    failures = 0

    def shot(page, tag):
        p = logs / "screenshots" / f"{datetime.now():%H%M%S}-{tag}.png"
        try:
            page.screenshot(path=str(p))
            log.info("screenshot %s", p)
        except Exception:
            pass

    log.info("mode=%s duration=%.0f min url=%s", "DRY-RUN" if args.dry_run else "LIVE", args.minutes, GAME_URL)

    with sync_playwright() as pw:
        while not _stop and time.time() < deadline and failures < args.max_failures:
            browser = ctx = page = None
            try:
                launch = {"headless": not args.headed, "args": [
                    "--disable-renderer-backgrounding", "--disable-background-timer-throttling",
                    "--disable-backgrounding-occluded-windows"]}
                exe = args.chromium or os.environ.get("CHROMIUM_PATH")
                if exe:
                    launch["executable_path"] = exe
                device = dict(pw.devices["iPhone 13"])
                device.pop("default_browser_type", None)
                ctx = pw.chromium.launch_persistent_context(str(Path(args.profile_dir).resolve()), **device, **launch)
                if args.cfg:
                    ctx.add_init_script(f"window.__idgBotCfg = {json.dumps(json.loads(args.cfg))};")
                ctx.add_init_script(AUTOPILOT_JS)
                if args.dry_run:
                    # Never touch the real leaderboard while testing.
                    ctx.add_init_script("try{localStorage.removeItem('rs26-profile')}catch(e){}")
                page = new_page(ctx, args, mock_state)

                last_progress = time.time()
                last_game_t = -1.0
                last_screen = None
                screen_since = time.time()

                while not _stop:
                    if page.is_closed():
                        raise RuntimeError("page closed")
                    screen = active_screen(page)
                    if screen != last_screen:
                        log.debug("screen -> %s", screen)
                        last_screen, screen_since = screen, time.time()

                    if screen in ("game", "countdown"):
                        st = page.evaluate(
                            "() => { const s = window.__idgState, b = window.__idgBot;"
                            " return s ? {t: s.t, score: s.score, lives: s.lives, running: s.running,"
                            " err: b && b.lastError, frames: b && b.frames} : null }"
                        )
                        if st and st["t"] != last_game_t:
                            last_game_t = st["t"]
                            last_progress = time.time()
                        if screen == "game" and st is None and time.time() - screen_since > 10:
                            raise RuntimeError("game running but state not exposed (bundle patch failed?)")
                        if time.time() - last_progress > 20:
                            shot(page, "stalled")
                            raise RuntimeError("game stalled for 20s")
                        if st and int(st["t"]) % 30 == 0 and args.verbose:
                            log.debug("t=%.0f score=%s lives=%s", st["t"], st["score"], st["lives"])
                        if time.time() > hard_deadline:
                            log.warning("hard deadline reached mid-round; stopping")
                            break

                    elif screen == "end":
                        res = page.evaluate("() => window.__idgBot && window.__idgBot.lastResult")
                        rank = read_rank_line(page)
                        rounds += 1
                        if args.verbose:
                            ev = page.evaluate("() => window.__idgBot && window.__idgBot.events")
                            (logs / f"events-{stamp}-r{rounds}.json").write_text(json.dumps(ev))
                        if res:
                            best = max(best, res["score"])
                            log.info("round %d: score=%s acc=%s%% blocked=%s leaked=%s own=%s lives=%s | best=%s | %s",
                                     rounds, res["score"], res["accuracy"], res["blocked"], res["leaked"],
                                     res["ownGoals"], res["lives"], best, rank)
                            writer.writerow([datetime.now().isoformat(timespec="seconds"),
                                             "dry" if args.dry_run else "live", rounds, res["score"],
                                             res["accuracy"], res["blocked"], res["leaked"], res["ownGoals"],
                                             res["lives"], rank])
                            csv_f.flush()
                        else:
                            log.warning("round %d finished but no result captured | %s", rounds, rank)
                        failures = 0
                        if time.time() >= deadline or _stop:
                            break
                        page.locator("#btnAgain").click()

                    elif screen == "start":
                        if time.time() >= deadline or _stop:
                            break
                        if not page.evaluate("() => !!window.__idgPatched"):
                            shot(page, "unpatched")
                            raise RuntimeError("bundle patch not applied; refusing to start an unpiloted round")
                        page.locator("#btnStart").click()
                        last_progress = time.time()

                    elif screen == "intro":
                        handle_intro(page, args)
                    elif screen == "recover":
                        handle_recover(page, args)
                    elif screen == "register-form":
                        click_in_active(page, "Back")
                    elif screen == "desktop-block":
                        raise SystemExit("Site served the desktop block page; mobile emulation failed.")
                    else:
                        if time.time() - screen_since > 30:
                            shot(page, f"stuck-{screen}")
                            raise RuntimeError(f"stuck on screen '{screen}'")

                    if time.time() >= deadline and screen not in ("game", "countdown"):
                        break
                    time.sleep(0.5)

                break  # clean exit from the inner loop
            except SystemExit:
                raise
            except Exception as e:  # recover: new browser, back off
                failures += 1
                log.exception("error (%d/%d): %s", failures, args.max_failures, e)
                if page is not None:
                    shot(page, "error")
                time.sleep(min(60, 5 * failures))
            finally:
                for obj in (ctx, browser):
                    try:
                        if obj:
                            obj.close()
                    except Exception:
                        pass

    csv_f.close()
    log.info("done: %d rounds in %.1f min, best score %s", rounds, (time.time() - started) / 60, best)
    return 0


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--minutes", type=float, default=240, help="run duration (default 240 = 4h)")
    ap.add_argument("--dry-run", action="store_true", help="mock register/recover/scores; nothing is submitted")
    ap.add_argument("--email", default=os.environ.get("IDG_EMAIL"))
    ap.add_argument("--nickname", default=os.environ.get("IDG_NICKNAME"))
    ap.add_argument("--profile-dir", default=None, help="browser profile dir (keeps your saved entry)")
    ap.add_argument("--out", default="bot_logs", help="logs/screenshots/rounds.csv directory")
    ap.add_argument("--chromium", default=None, help="Chromium executable path (or CHROMIUM_PATH env)")
    ap.add_argument("--headed", action="store_true")
    ap.add_argument("--max-failures", type=int, default=20)
    ap.add_argument("--cfg", default=None, help='autopilot tunables as JSON, e.g. \'{"shootPower": false}\'')
    ap.add_argument("-v", "--verbose", action="store_true")
    args = ap.parse_args()
    if args.profile_dir is None:
        args.profile_dir = "bot_profile_dry" if args.dry_run else "bot_profile"
    sys.exit(run(args))


if __name__ == "__main__":
    main()
