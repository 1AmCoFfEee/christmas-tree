# Magic Christmas Tree

A cinematic, interactive Christmas tree made with React, Three.js and MediaPipe. Shape its particles with hand gestures, explore a small memory gallery, and switch between five softly blended color palettes. The scene keeps a pure black background.

## Features

- Five color themes: Champagne Dream, Rose Romance, Frozen Starlight, Emerald Christmas and Celestial Galaxy. Palette changes interpolate over about 1.8 seconds.
- A GPU foliage particle system with delayed, spiral gathering, orbital dispersion, soft shimmer and a warm spiral light ribbon.
- Instanced ornaments and fairy lights, plus High / Medium / Low quality presets.
- Local photo upload, portrait-aware photo display, mouse/touch selection and a camera-free Memory Gallery.
- A camera-free Memory Gallery with a scrollable grid and keyboard/touch-enabled slideshow.
- Optional MediaPipe controls for confirmed open-palm dispersal, closed-fist assembly and relative-delta yaw/pitch control while dispersed.
- Manual Disperse / Assemble controls share the same guarded scene transitions as gesture control.
- Camera and gesture control starts only after the user enables it. Camera preview visibility is controlled separately; hiding it does not stop recognition.
- GPU-driven snowfall with Off, Light, Medium and Heavy settings, plus speed and wind controls.
- Optional local background audio with volume, fade-in/out and subtle star/ribbon response.
- A short intro, camera preview, fullscreen, reset, collapsible controls and idle UI fade.
- Mouse drag, touch and scroll remain available when the camera is off.

## Run locally

Requires Node.js 18 or newer.

```bash
npm install
npm run dev
```

Create a production build with `npm run build`.

## Interaction

| Input | Action |
| --- | --- |
| Open palm | Disperse the tree into a nebula |
| Closed fist | Assemble the nebula into the tree |
| Move an open palm in the nebula | Rotate and pitch with inertial damping |
| Mouse drag / single-finger touch | Orbit the view |
| Scroll | Zoom the view |
| Click a photo | Open it in the memory viewer |
| `H` | Toggle the interface |
| `Esc` | Close the gallery or focused photo |

Camera access is off until the user explicitly enables Gesture Control; it is never enabled automatically after a refresh. Show / Hide Preview only changes the preview window and does not stop the camera or recognition. Hand tracking requires camera permission and a secure context (`localhost` or HTTPS). The MediaPipe WASM and model are fetched from public CDNs; the app itself does not use a backend or paid API.

Open **Advanced settings → Gesture debug** to show the current detected posture, hand position, yaw/pitch, angular velocity and recognition frame rate. Gesture processing pauses while a photo or the gallery is open; the camera stream itself remains active.

Open **Memory Gallery** to browse the same preset and uploaded photos without enabling the camera. Grid thumbnails preserve each image's aspect ratio. Select one to enter the slideshow; use the arrows, keyboard ← / →, or swipe on touch screens. Play starts automatic playback, Loop controls wrapping, and Esc or × exits.

## Themes and quality

Use the control panel to select a theme and rendering quality. Theme colors and the main visual parameters are centralized near the top of `src/App.tsx` in `THEMES`, `CONFIG` and `QUALITY`.

- `CONFIG.counts` controls foliage, photo ornaments, decorative elements and lights.
- `CONFIG.tree` controls the tree height and radius.
- `CONFIG.physics` controls gathering and palette transition timing.
- `CONFIG.gestures` controls posture confirmation, tracking recovery, relative-motion dead zone, rotation sensitivity, speed limits, pitch range and damping.
- `CONFIG.snow` controls particle counts, snow speed range and sway; the panel exposes snowfall level, speed and wind.
- `QUALITY` controls pixel ratio, particle count, photo count and star dust for High, Medium and Low.

High quality targets capable desktop GPUs; 60 FPS cannot be guaranteed across all hardware, browsers or display resolutions. Choose Medium or Low on mobile or when the frame rate drops.
The selected theme, quality, snowfall level/speed/wind, rotation sensitivity and camera-preview preference are saved in local storage. Camera/gesture permission and state are deliberately never saved.

## Memories and music

- Preset images are loaded from `public/photos/top.png` and `public/photos/1.png` through `7.png`. Change `TOTAL_NUMBERED_PHOTOS` alongside the files when adding presets.
- Use **Upload memories** to add local image files for the current browser session. Portrait photos preserve their aspect ratio.
- Add audio files you have permission to publish (MP3, WAV, OGG, M4A, AAC, FLAC, OPUS or WebM) to `public/music/`. Vite scans the folder during development and builds, so no filename or source-code changes are needed.
- One bundled track becomes the default; multiple tracks appear in the playlist. The player attempts autoplay and waits for a user interaction if the browser blocks it.
- Use **Add Music** to add one or more local audio files. Uploads and player settings are stored in IndexedDB in that browser only; they are not sent to the server or shared with other visitors.
- The player supports playback controls, previous/next, shuffle, Loop One/Loop All, seeking, volume, track removal and resetting to bundled music. Audio playback is never forced if the user has paused it.
- `public/music/` is intentionally ignored by Git by default. Only force-add tracks when you have the right to redistribute them publicly (for example, `git add -f public/music/your-track.mp3`). Browser uploads remain local to each visitor and are never deployed.

## GitHub Pages

The app is a static Vite site and needs no server-side runtime. The Vite build automatically uses the repository subpath from `GITHUB_REPOSITORY`; local development continues to use `/`. The included workflow builds and deploys `main` on every push and can also be started manually.

1. Push the project to the `main` branch on GitHub.
2. In the repository, open **Settings → Pages** and set **Build and deployment → Source** to **GitHub Actions**.
3. Wait for the **Deploy to GitHub Pages** workflow to complete. The project site URL is `https://1amcoffeee.github.io/christmas-tree/`.

The workflow uses Node.js 22, `npm ci`, and `npm run build`, then deploys the generated `dist/` directory using GitHub's Pages Actions. Photos in `public/photos/` are included in the public site; review them and confirm you have permission to publish them before pushing. The current preset image files total about 18.6 MB, which may increase first-load time on mobile.

Camera hand tracking requires a secure context (HTTPS), camera permission and access to the version-pinned MediaPipe CDN and official model URL. It has not been tested on the live GitHub Pages site; mouse/touch interaction works without a camera.

## Credits & Acknowledgements

This project is a customized and significantly enhanced version of the original Christmas Tree project created by [moleculemmeng020425](https://github.com/moleculemmeng020425/christmas-tree).

Redesigned, extended, and maintained by [1AmCoFfEee](https://github.com/1AmCoFfEee).

### Major Enhancements

- Redesigned visual appearance and UI/UX.
- Five customizable visual themes.
- Improved hand gesture recognition.
- Continuous 360-degree horizontal rotation with inertial damping.
- Vertical camera pitch control.
- Manual Disperse and Assemble controls.
- Interactive Memory Gallery and local photo uploads.
- Dynamic snowfall effects.
- Faceted 3D Christmas star with theme-responsive colors.
- Custom background music, playlist controls, and local persistent music storage.
- Responsive desktop and mobile experience.
- Automated GitHub Pages deployment.

Special thanks to the original developer for the inspiration and foundation of this project.

## License

MIT. See [LICENSE](./LICENSE) for the full license text and copyright notices.
