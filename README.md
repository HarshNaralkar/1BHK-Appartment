# Apartment Loft: interactive 3D walkthrough

Interactive eye-level walkthrough, room views, lighting presets (day/night, brightness, warmth), colour themes, and drag-to-arrange furniture in a collapsible left sidebar. Static files only — ready for GitHub Pages and smooth on phones.

## Publish with GitHub Pages
1. Create a repository and upload **the contents of this folder** (`index.html` at the top level).
2. Repository **Settings → Pages → Build and deployment → Deploy from a branch**.
3. Branch **main**, folder **/ (root)**, then **Save**.
4. After a minute or two the site is at `https://<your-username>.github.io/<repository>/`.

## Test on your PC
Double-click `Open_Tour.bat` in the parent folder, or run:

    python -m http.server 8000

then open `http://localhost:8000`.

## Controls & features
- **Walk (Walkthrough)**:
  - **Auto walk through home**: glides room-to-room at eye level.
  - **Walk to room**: one-click smooth glide to Entrance, Foyer, Bathroom, Living, TV lounge, Dining, Kitchen, Bedroom, or City view.
  - **Click/tap the floor** to walk straight there.
  - **WASD / Arrow keys** or the on-screen **D-pad** to step freely.
  - **Drag** to look around with smooth inertia.
- **Views**: 19 verified room & overview camera angles.
- **Light**: 6 presets (`Daylight`, `Crisp bright`, `Golden hour`, `Soft evening`, `Night lamp`, `Warm studio`) plus live Night mix, Brightness, and Warmth sliders.
- **Colours**: 6 room themes plus individual wall, floor, sofa, wood, and accent swatches.
- **Arrange**: Preset layouts, drag-to-move furniture, `-45°` / `+45°` rotate, Top view, and Reset.
- **Keyboard**: `W/A/S/D` or `Arrows` walk, `Space` toggle auto-walk, `N` day/night, `R` overview, `F` full screen.

## Notes
- Three.js and the Draco decoder load from `cdn.jsdelivr.net`, so the first visit needs internet.
- After changing any file, bump `VERSION` in `sw.js` so phones fetch the new copy.
- Night textures preload quietly in the background after load so switching lighting is instant.
