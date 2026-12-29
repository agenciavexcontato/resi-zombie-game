# Changelog

The version is in `package.json`, and the game shows it in the bottom-right corner. Until 1.0:

- the middle number goes up for something players notice, such as a new zombie, weapon or feature;
- the last number goes up for fixes and balance changes.

`PROTOCOL` in `src/sim/protocol.ts` is separate: it only goes up when old pages can no longer talk to the server.

## 0.22.0

- The condo looks like a horror film: cracked concrete, peeling plaster, wet asphalt, rust, rotten wood and dirty cloth. No two
  places wear the same way.
- Street lamps, floodlights and burning barrels light the night, with soft shadows. Fog lies on the ground, dust and ash float,
  smoke rises from the barrels and steam from the manholes, and faulty lamps throw sparks.
- Puddles, dirt, rust and old handprints on walls and ground. The blood of zombies stays for a few minutes and then fades.
- Guns have weight: they lag behind a turn, smoke, and throw out empty cartridges. A shot leaves sparks on metal, dust on
  concrete, splinters on wood and a wound on a zombie.
- No two zombies look alike, and their eyes glow in the dark.
- The picture has bloom, exposure that adapts like an eye, cold colours, film grain, and a lens that suffers with every blow.
- When a computer cannot keep up, the game draws fewer pixels instead of fewer frames.
- Graphics come in three levels: low, medium and high. They can be chosen right before a game starts, along with motion blur,
  which can be turned off.
- Turning on the flashlight no longer freezes the game for a moment.

## 0.21.0

- A plainer main menu: Play Singleplayer, Play Multiplayer, Options, Controls and Credits, as white words without boxes.
- Volume, graphics and fullscreen are under Options. The keys, mouse sensitivity and field of view are under Controls.
  The pause menu still has all settings in one place.
- Credits lists the people who contributed to the game on GitHub, and keeps itself up to date.

## 0.20.0

- The game can be played on phones and tablets, held sideways. They get their own HUD: a stick to walk, buttons for sprint,
  aim, fire, jump, roll, grenades, reload, flashlight, view, scores and pause, and a bar of weapons to tap.
- Holding the sprint button runs ahead without the stick. A tap keeps sprint on for the stick.
- A finger anywhere else looks around. Sliding off the fire button aims while shooting.
- Phones start in fullscreen where the browser allows it, which can be turned off in the settings.
- With a mouse and keyboard, nothing changes.

## 0.19.1

- Batteries for the flashlight are rarer: ordinary zombies and Bloaters leave them behind less often. Bosses still always
  drop one.
- A battery picked up now gives two cells instead of three.

## 0.19.0

- The multiplayer server only starts when someone creates a room. Opening the multiplayer menu just looks for open rooms.
- While the server starts, a log shows what is happening on AWS: the state of the machine, what has started on it, and
  whether the game answers.
- Invite links, room codes to type in and hidden rooms are gone. Every room is in the list of open rooms.
- Whoever loses the connection finds their room in the list for half a minute, even if nobody else is in it.

## 0.18.0

- The game can fill the whole screen: turn on "Play in fullscreen" in the settings. Esc pauses and leaves fullscreen, and
  Resume goes back to it.

## 0.17.0

- A new boss, the Bull, comes with wave 8 and brings half a horde. It is huge, thin and fast, with its head upside down and an
  arm on its back.
- It charges and drags whoever it catches along on its horns. Up close it stomps, which leaves everyone around it dazed for
  two seconds, unless they jump.
- It does not fit into the buildings, but rams them until everyone inside is out or dead.
- From wave 12 on, boss waves bring as many Brutes as Bulls: two of each, then four, then eight.

## 0.16.1

- Zombies no longer get stuck on the doorstep of a building, or at the corner of a ledge too high to climb.

## 0.16.0

- Fog can roll in during a game, obscuring distant views and minimap markers for a few minutes. In multiplayer, everyone
  shares the same weather.

## 0.15.0

- The blocks of flats look lived in: cream walls with brick red bands, dark grey entrances and a dark base, in place of
  the clean light grey and pink.
- Rain has left dark streaks under the roofs, plaster peels off near the ground, and there are cracks and chipped paint.
  Buildings next to each other have different stains.

## 0.14.1

- The plates for health, armor, flashlight and ammo are a quarter smaller.

## 0.14.0

- Press Left Alt while moving to roll in that direction, at a cost of 40% energy. Teammates can see the roll too.
- The body rolls in the chosen direction, and the first-person view turns with it. Guns cannot fire until the roll ends.

## 0.13.0

- The flashlight runs on a battery of ten cells. It only uses them up while it is on, and goes out with the last one: a full
  battery is about enough for one night. Turn the light off with F to save it.
- While the flashlight is on, its cells are shown in green above health and armor.
- Zombies drop batteries, a Brute always. Each gives three cells, has a green ring and shows as a green dot on the minimap.
- A new game starts with a full battery, and so does coming back from being down.
- In multiplayer the flashlight is off when a new game starts in the same room, as it already was in single player.

## 0.12.0

- The minimap shows only the slice of the map and markers within the player's forward field of view.

## 0.11.0

- The slash with the knife is one smooth sweep, from left to right. It hits a moment later than before, just as often.
- A stab with the knife takes energy, the same that sprinting uses up. A few in a row are fine; after that they get slower,
  and there is none left to run away with. Without enough energy only the slash works.
- The sniper rifle has a proper telescopic sight, with glass at both ends. It can be seen in your hands, on teammates and on
  a rifle lying on the ground, which is also a little larger.
- The sniper rifle no longer aims while it is drawn or reloaded, or while the bolt is worked after a shot. Keep the right
  button held to aim again as soon as it is ready.

## 0.10.0

- Health, armor and ammo are now large yellow figures on dark plates in the bottom corners.
- Armor is always shown, as a number instead of a bar that only appeared with a vest.
- The energy for sprinting is a bar along the foot of the health and armor plate.

## 0.9.0

- A game starts with only the knife and the pistol. The shotgun, the SMG and the sniper rifle have to be found.
- Zombies rarely drop a gun when they die, always one that somebody still lacks. The stronger the zombie, the likelier:
  walkers hardly ever do, a Brute every other time.
- A gun on the ground has a large turquoise ring, shows on the minimap and stays for a minute. It comes loaded, with a few
  spare rounds.
- The pistol comes with fewer spare rounds at the start: one magazine instead of three.
- Ammo is only dropped for guns that somebody has, and clearing a wave gives ammo for your own.
- You keep your guns when you come back from being down, but not for a new game.

## 0.8.0

- A knife, on key 1. The guns move up by one, to keys 2 to 5. A game still starts with the pistol in hand.
  - Left click: a quick, weak slash that sweeps to both sides.
  - Right click: a slow, strong stab. It stops a walker of the first waves with one blow to the body.
  - It needs no ammo, so there is always something left to fight with.
  - In multiplayer the others see it in your hand, and kills with it have their own icon.

## 0.7.1

- The stairs in the buildings have steps of a natural size: 18 cm high, where they were 25 cm. The floors are thinner, and
  the buildings are about 4.5 m less tall.

## 0.7.0

- Every block of flats of the condo is now a low-poly building you can enter: 22 of them, each with a hall and stairs up to
  the third floor.
- Zombies follow you inside and up the stairs. In there they attack only when they see you.
- Players are 1.73 m tall, a little smaller than before. Under the ceiling of a building they jump less high.
- A slider for the field of view, in the menu and in the pause menu.
- The moon no longer lights the night, so the flashlight matters more.

## 0.6.0

- Reloading in first person is done by hand. How long it takes has not changed:
  - Pistol: the empty magazine comes out, a new one goes in, and the hand pulls the slide.
  - Shotgun: shells go in one at a time, and the hand works the pump afterwards, as it does after each shot.
  - SMG: the empty magazine comes out, a new one goes in, and the hand pulls the cocking handle.
  - Sniper rifle: the hand opens the bolt, changes the magazine and closes the bolt. It also works the bolt after
    each shot.
- The sounds of reloading follow the hands.

## 0.5.1

- The stamina bar is pale yellow, so it is no longer mistaken for the blue vest bar.

## 0.5.0

- Nights are much darker, so the flashlight matters.
- The minimap dims with the time of day and is darkest at night. The dots on it stay bright.

## 0.4.0

- Sniper rifle, on key 4: aiming looks through a telescopic sight, and one bullet stops most zombies. It starts
  empty and has its own ammo drop.
- Grenades, thrown with G. A game starts without any: each cleared wave gives 3 and a drop gives 1, up to 6.
  The blast hurts zombies and whoever threw it, but not teammates. Walls and cars give cover.
- Ballistic vest, dropped by zombies: it takes 60% of each blow until it is worn out, but does not help against
  acid on the ground. Everyone can see who wears one.
- The health bar is red, and the vest has a blue bar right below it.
- New look for the submachine gun.
- New sounds for the sniper and for explosions.

## 0.3.0

- The shotgun and the SMG start with an empty magazine, so only the pistol has ammo at first.
- The flashlight is off when a game starts. F turns it on.

## 0.2.0

- Day and night: a game begins by day, then goes through sunset, night and dawn, and starts over.
- The flashlight is faint in daylight and strong at night.
- Everyone in a multiplayer room sees the same time of day, and a new game begins a new day.
- Text over the game is easier to read against a bright sky.

## 0.1.0

The first numbered version, with everything made before it:

- Waves of zombies in the condo, in first or third person, with pistol, shotgun and SMG.
- Walkers, Leapers, Bloaters and flying Harpies, and boss waves with Brutes.
- Ammo from drops and from clearing a wave.
- Online multiplayer in rooms of up to 16 players.
- Zombies and players fall as ragdolls when they die.
- The version is shown in the bottom-right corner.
