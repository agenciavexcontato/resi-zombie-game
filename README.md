# Resi Game

Low-poly, wave-based zombie shooter in three.js, set in the condo from `condo.glb`.

    npm install
    npm start        # opens the game in the browser
    npm run build    # static build in dist/

Controls: WASD move, Shift sprint, Space jump, mouse aim, left click shoot, right click aim,
1/2/3 or wheel to change weapon, R reload, V first/third person, F flashlight, Enter start the
next wave early, Esc pause.

## Where to tune things

| What | File |
| --- | --- |
| Weapon damage, magazines, fire rate, spread | `WEAPONS` in `src/weapons.js` |
| Zombie health, speed, score | `TYPES` in `src/zombies.js` |
| Zombie attacks | the `switch` in `Zombie.update`, `src/zombies.js` |
| Zombie and player looks | `src/characters.js` |
| Wave size and mix | `Waves.roster` in `src/waves.js` |
| Light, fog, flashlight | `#light` in `src/main.js` |

The map is only ever read from `condo.glb`. Collision, zombie pathfinding, spawn points and the
minimap are computed from its triangles when the game loads, so a new export of the model
works without changes as long as it keeps the same position and scale.

Prompt inicial: 

Create a low-poly zombie 3d game using three.js. The game is called "Resi Game". It will be possible to alternate between first and third person view. The zombie game will be based on waves. Create three types of zombies, with different appearances and attacks. The player's weapown can be these: pistol, shotgun and submachine gun. Most important: do not generate scenario or map, use as reference the existing 3D Model of Residencial's file: @condo.glb