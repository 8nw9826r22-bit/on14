# 1968 Volkswagen Beetle 1500 simulator

A driving simulator of the US-market 1968 Type 1 "1500": 1493 cc, 4-speed manual, swing-axle rear suspension with equalizer spring, drum brakes, 5.60-15 crossply tyres. It runs in a browser from static files. There is no build step.

## Put it on GitHub Pages

1. Unzip the file. Everything is at the top level; keep it that way.
2. On GitHub, create a repository, choose **Add file > Upload files**, drag in all the unzipped files and commit.
3. Open **Settings > Pages**. Under "Build and deployment" choose **Deploy from a branch**, then branch **main** and folder **/ (root)**, and save.
4. After a minute or two the address shown on that page is live. Open it on a computer or an iPhone (sideways).

Opening `index.html` by double-clicking will not work, because browsers block modules and data files on `file://`. To try it on your own computer, run `python3 -m http.server` in the folder and open `http://localhost:8000`.

## First drive

The car starts in Automatic with D selected. Press **W**: the simulated driver starts the engine, releases the handbrake and pulls away. For Manual press **M**, hold **F** until the engine fires, and press **H** for the handbrake.

## Keyboard

| Key | Action |
|---|---|
| W or Up | Throttle |
| S or Down | Brake |
| A, D or Left, Right | Steer. Let go and the tyre forces centre the wheel |
| X | Hold the steering straight |
| H | Handbrake on or off |
| F | Hold to turn the starter |
| M | Manual or automatic |
| E, Q | Gear up, down (automatic: R, N, D) |
| 1 2 3 4, N or 0, R | Choose a gear, neutral, reverse |
| Space | Clutch down (manual). Let go and it rises slowly, about 2.4 s |
| Z | Hold to bring the clutch up faster |
| L | Light switch: off, side lights, headlights |
| B | Dipped or main beam |
| , and . | Left and right indicator. Cancels itself as the wheel comes back |
| J | Hazard flashers |
| C | Day or night |
| G | Suspension test lanes |
| V | Camera: behind the car or driver's seat |
| T | Hide or show the readout |
| P | Wheel loads, slip, camber, g and drum temperature |
| Backspace | Back to the middle |
| K | Key list |

Pulling away in manual: Space down, 1, bring in a little throttle, let go of Space. Reverse has no synchromesh, so stop first.

## Phone

Hold the phone sideways. Throttle, brake and clutch are sliding pads that return when you lift your finger. Slide the clutch up slowly to control the bite. The steering strip works from wherever you touch it; let go and the wheel centres itself. Hold **Start** to start the engine. **Hide** removes the readout and leaves the driving controls.

## Lights

They are wired like the 1968-69 US car. Headlights, side lights, tail lights, plate lamp and hazards work with the ignition off. Indicators, brake lights and reversing lights need it on. Each rear lamp has three separate bulbs: indicator at the top, brake and tail in the middle, reversing light behind the clear lens at the bottom. Bulbs take time to heat and cool, and dim when battery voltage drops, for example while the starter turns.

The headlights are 1968-style US sealed beams: a warm tungsten colour, no sharp cut-off, and a dipped beam aimed down and to the right. No beam measurement from 1968 was found, so the pattern is shaped to stay inside the limits of a later US standard for the same type of lamp (SAE J1383). It is dimmer than a modern car's beam, as it should be.

## Suspension test area

Press **G** or **Tests** and pick a lane. The car is placed far enough back to reach the suggested speed; go faster or slower if you like. There are 11 lanes:

- Four random roads, ISO 8608 classes A (very good) to D (poor)
- Speed humps: 100 mm Watts profile, then 75 mm round, sinusoidal and flat-top
- Washboard, both wheels together
- Washboard, left and right opposed
- Potholes
- Twist blocks
- Belgian pavé
- Manhole covers

The wheels follow the same surface you see. **P** shows wheel load and suspension travel as you drive.

## What is modelled

Physics runs at a fixed 1000 steps per second, whatever the frame rate. The body has six degrees of freedom, and each wheel has its own mass, suspension movement and spin, solved together with the body. Jacking and tuck-under come from the swing-axle geometry. The engine is driven by manifold pressure, with friction, pumping loss, idle, stall and starter. Automatic mode is a simulated driver working the same clutch and lever. It presses the clutch before the engine can stall, including in panic stops, slides and spins, and restarts the engine if something else stops it.

There are no speed caps or stability aids. Two things about input are worth knowing: the arrow keys turn the wheel more slowly at speed, as a person would, and the "driver's" arms are limited to 30 N m.

`car-data.json` holds every figure about the car, with unit, source, status and uncertainty. The physics reads it when it starts, so you can edit a value and reload. Constants that only shape the numerical method (smoothing, contact points of the body shell, slip limits) are in `physics.js`.

## Tests

With Node.js 18 or later: `node tests.js`. It runs the same physics without graphics and rewrites `test-report.md`. Read that report before trusting the handling: many tyre, damper and spring figures are estimates.

## Files

`index.html`, `style.css`, `main.js` (screen, controls, cameras), `physics.js` (car), `driver.js` (automatic mode), `road.js` (test lanes), `lights.js` (light circuits and beams), `lamps.js` (how the lights are drawn), `car-data.json` (data and sources), `tests.js`, `test-notes.md`, `test-report.md`, `beetle.glb` (car model), `three.module.min.js`, `GLTFLoader.js`, `BufferGeometryUtils.js` (three.js 0.170.0, import paths changed for this flat layout), `three-LICENSE.txt`, `package.json`.

## Credits and licence

Car model: "1968 Volkswagen Beetle" by Ddiaz Design, https://sketchfab.com/3d-models/1968-volkswagen-beetle-969a477451ee40bb8e715ec0907d187e, licensed CC BY-NC-SA 4.0 (http://creativecommons.org/licenses/by-nc-sa/4.0/). The licence requires this credit, does not allow commercial use, and applies the same licence to adapted versions. The file is unchanged; when it loads, the simulator scales it, splits the tyres and separates the steering wheel.

three.js: MIT licence, see `three-LICENSE.txt`.
