# The Middle: 3D football referee simulator

You are the referee. Two AI assistants run the lines. Decisions are made in real time and assessed against a
deterministic rule engine based on a summary of the IFAB Laws of the Game 2026/27.

## Deploy to Cloudflare Pages

**Quickest (no install):** Cloudflare dashboard → Workers & Pages → Create → Pages → Upload assets, and upload
the contents of `dist/`. The optional AI commentary function is not included in a drag-and-drop upload.

**From Git:** push this folder to a repository, connect it in Pages, and set
build command `npm run build`, output directory `dist`, Node 22.

**From a terminal:** `npm install`, then `npm run deploy` (uses Wrangler).

Client-side routes work because Pages serves `index.html` for unknown paths when there is no `404.html`.
For AI commentary, add a Workers AI binding named `AI` (see `wrangler.toml`). No API keys are needed in the frontend.

## Develop

    npm install
    npm run dev        # local server with rebuild
    npm test           # headless rules, match, drill, save and assistant tests
    npm run typecheck

## Default controls (all rebindable in Settings)

WASD move · Shift sprint · drag or Mouse look · wheel zoom · C camera · Q watch ball · Tab/click select player ·
E talk · Space or Z whistle · X long whistle · V advantage · B play on · J direct FK · N indirect FK · P penalty ·
M offside · T throw-in · G goal kick · K corner · O goal · L dropped ball · Y yellow · U red · I second yellow ·
7/8 ask AR · F acknowledge flag · R watch · 9 substitution · 0 added time · H end half · , countdown · . VAR ·
Alt + decision key: signal only · Esc pause and save

Assistant training: A/D move · F offside · G foul · 1/2 throw-in · Y goal kick · U corner · O goal · X lower

## Layout

    src/sim        engine, ball physics, player AI, incidents, Laws (laws.ts), evaluation
    src/officials  controller interface, AI assistants, AI referee used in assistant training
    src/modes      drills, tutorial, career, assistant grading, replay recorder
    src/gl         WebGL 2 renderer, stadium, animated figures, cameras
    src/ui         React interface
    src/audio      synthesised Web Audio sound and browser speech
    src/save       versioned JSON saves and IndexedDB

All match state, including the random generator and officials' observations, is plain JSON, so a save resumes
deterministically. To update the Laws, edit `src/sim/laws.ts`.

## Multiplayer preparation

Officials send an `Intent` (movement plus commands) through `OfficialController`. Either assistant can be given a
`HumanController` in place of the AI. Not yet built: networking, a fourth-official controller, assistant commands
other than movement and flags, and separate communication / signal / offside classes (that logic is in the engine,
the assistant module and the figure renderer).

## Known limitations (version 0.1)

- Uses a purpose-built WebGL 2 renderer, not Three.js. Players are stylised but anatomically shaped articulated figures (faces, hair, kit detail) with procedural
  animation, not photorealistic motion-captured models.
- Football AI is simpler than a real match: limited tactics, set-piece routines and goalkeeping.
- Only the offences listed in `laws.ts` are modelled. No extra time or penalty shoot-out.
- VAR is a basic review prompt. The fourth official has no on-pitch model.
- Replays last for the current session and are not stored in save files.
- No online career storage (D1).

## Restarts, whistle and controls

- Every restart waits for your whistle. One blast normally, two for half-time, three for full time.
- After awarding a free kick, click the pitch to place the ball, or press 6 to place it just in front of you.
- W A S D move, Shift sprints, drag the mouse or use the left and right arrow keys to turn.
- The game lowers render resolution, then shadows, if the frame rate drops. The current frame rate is shown beside the menu button.
- Throw-ins, offside free kicks and most penalties restart on your signal alone (no whistle). A penalty taker sometimes asks for the whistle; then blow it. Other restarts still need the whistle.
- Goalkeeper eight-second rule: you count the last five seconds with a raised arm; if he goes over, award the corner.
- Assistants flag offside when the player gets involved. A prompt appears if flag alerts are on.
