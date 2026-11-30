# Identity Defense autoplayer

A bot for the Semperis **Identity Defense** booth game (Reversim Summit 26). It plays rounds back to back for a set time, 4 hours by default. The game posts each round's score itself, the same as for a human player.

## How it works

| Part | What it does |
|---|---|
| `identity_defense_bot.py` | Uses Playwright to open the game as an iPhone 13 (the site only allows phones). It finds your entry, clicks **Start** and **Play again**, logs each round, and stops on time. It also handles crashes, stalls and stuck screens. |
| `autopilot.js` | Injected into the page. On every animation frame it reads the game state, picks a target and steers with a pointer move. It holds **Space** to fire, but only when it's safe. |

It reads game state by patching one line in the game bundle as it loads: `let f={t:0,...}` becomes `let f=window.__idgState={...}`. The bot uses this only to read state. Inputs go through the game's normal handlers.

### Game rules (from the game's source)
- A round is 120 s with 3 lives. There are 4 levels, each 30 s, and they get faster and denser.
- **Red** are attackers: a hacker has 1 HP and is worth 100 × combo; ransomware has 2 HP and is worth 300 × combo. Combo goes up to ×5. A red that crosses the perimeter costs a life and resets the combo.
- **Green** are your own users and controls. Shooting one costs −150 (user) or −200 (control) and resets the combo. Letting one pass gives +50 or +100, and a control also restores a life.
- **Purple** is a power-up: shoot it for a 4 s triple shot with faster fire.
- Final score = points + 250 for each life left.

### Strategy
- **Pick targets by deadline.** Of the reds it can still kill, it goes after the one that will reach the muzzle line first, allowing for movement time, the HP left and bullet travel.
- **Only fire on clean lines.** Bullets go straight up and tokens fall straight down, so it can work out exactly what each shot will hit. It fires only when every bullet will hit red or purple first, after counting the bullets already in flight. It never fires into a column with green in the way.
- **Don't fire extra bullets.** It never fires more bullets than the target's remaining HP. Extra bullets keep flying and can hit a green token that spawns at the top later.

## Setup

```bash
pip install -r bot/requirements.txt
python -m playwright install chromium        # or point --chromium / CHROMIUM_PATH at an existing Chrome
```

## Usage

1. **Register once on your phone.** Use your real details: the organisers call the top scorer.
2. **Test with a dry run.** Register, recover and score calls are mocked, so nothing reaches the leaderboard:
   ```bash
   python bot/identity_defense_bot.py --dry-run --minutes 10 -v
   ```
3. **Do the live run.** Use the same email and nickname you registered with:
   ```bash
   IDG_EMAIL=you@example.com IDG_NICKNAME=yournick \
     nohup python bot/identity_defense_bot.py --minutes 240 > bot.out 2>&1 &
   tail -f bot.out
   ```
   It stops starting new rounds once the time is up, lets the current round finish, then exits. `Ctrl-C` or `SIGTERM` stops it the same way.

### Output (`bot_logs/`)
- `run-*.log`: the full log.
- `rounds.csv`: one row per round with score, accuracy, blocked, leaked, own goals, lives and the game's rank line.
- `screenshots/`: taken on errors and stalls.
- `events-*.json` (with `-v`): a snapshot of the frame before every leak or own-goal, for tuning.

### Options
`--minutes` sets how long to run. `--headed` shows the browser window. `--profile-dir` sets where the browser profile is kept; this is what keeps your entry saved. `--out` sets the logs directory. `--cfg '{"shootPower":false}'` passes autopilot settings. `--max-failures` sets how many recoveries to attempt before giving up.

### Recovery
A crash, a stall (game clock frozen for 20 s) or a screen stuck for 30 s makes it save a screenshot, then close and relaunch the browser. It waits longer after each failure, up to 60 s. If the game is redeployed and the bundle patch no longer matches, it logs an error and restarts rather than playing blind.

### Offline simulator
`bot/sim/sim.js` is the game engine ported from the bundle. It runs the real `autopilot.js` under a small DOM shim, so you can tune the bot without a browser or the network:
```bash
node bot/sim/sim.js --n=60                                         # 60 seeded rounds, prints the mean score
node bot/sim/sim.js --n=60 --cfg='{"hyst":0}'                      # try different settings
node bot/sim/sim.js --trace --seed=3 --from=60 --to=75             # frame-by-frame trace
```
Current defaults: mean about 104k over 60 rounds, with no sudden deaths. The theoretical maximum is 115,350.
