# RecompLauncher brand rules

One page that the website, the launcher, Android and any future app all follow. Colours and fonts stay as they are; these rules are about shape, space and restraint.

In this repo the rules live in the section headed "The look" at the end of `ui/app.css` (desktop), `ui/tv.css` (Big Picture) and `ui/phone.css` (Android). The corner sizes are the `--r-xs`, `--r-s`, `--r-m` and `--r-l` values at the top of `ui/app.css`. Feature icons come from `ui/feature-icons.js`. A change to the look follows this page, or changes this page in the same pull request.

## Logo

- Dark: the standard logo, with its gradient. The logo is the one thing that keeps a gradient.
- OLED: all white, mark and words.
- Light: all black, mark and words.
- Verified Developer is the filled seal. Android is always the Android robot.

## Appearance

- Four choices: Auto, Dark, OLED, Light. Auto is the default and follows the computer or phone.
- OLED is pure black on every surface. Thin lines do the separating.
- In Light, only the slider stays dark, because it sits on game art. The footer is light.
- Light uses the darker teal and amber. No teal or yellow text on white.

## Corners

| Size | Used for |
| --- | --- |
| 4 | Tiny marks: score chips, small list covers |
| 6 | Flags and badges on covers |
| 8 | Buttons, inputs, cover art |
| 12 | Panels, the slider, pop-ups, menus |
| Round | Only dots, faces and switches. On phones also the tab bar and the main button |

No other corner sizes.

## Icons

One open-source line set (Lucide), one icon per feature, picked by plain word rules. The same on the website, launcher and Android. Never inside a coloured tile, and no star or blob standing in for a real icon.

## Words

- Title Case on buttons, headings and short labels. First and last word always capital.
- Sentences stay sentences.
- RecompLauncher pages talk about RecompLauncher only.

## Do

- Let the game's art carry the colour. Our own surfaces stay plain.
- Use teal for one thing per screen: the main action, or what is selected.
- Show selection with one thin teal ring.
- Console is always a colour dot and the console name. A dot is just a dot.
- Features are an icon and a name. Long explanations go in the README.
- Put things you can press in a row of buttons. Put facts in text.
- One panel per group, with dividers inside. Rows in a panel start with a small label (Show, Filter, Only).
- A drop-down is at least as wide as the box that opens it, starts at the same edge, and never cuts off a name.
- When a row wraps, the next line starts where the first one did.
- Fill the row: name, game and console, then the value at the end. No long empty middle.
- Leave the same space on both sides. Columns that sit above each other end on the same line.
- Buttons that sit in one bar share one height and one corner.
- Long instructions live in a section you open (Before You Play), not in the middle of the facts.
- On a phone, featured games are a row you swipe. Nothing slides by itself.
- Left-align names under covers, one size, cut with "…" when too long.
- Use glass only on bars that float over art.
- Backdrops load at the largest size the art has. Smaller art gets a little blur, only as much as it needs.
- Motion uses one curve and two speeds: quick for presses and hovers, a little slower for things that open.

## Don't

- No glow under buttons or covers. No colour clouds in the background.
- No gradients on buttons, numbers or icons. Otherwise a gradient is only a dark fade over art so text stays readable.
- No blinking or pulsing dots. Nothing animates forever.
- No tilted or fanned covers.
- No double outlines.
- No pill shapes for flags and tags.
- No coloured stripe down one side of a box or menu item.
- No box inside a box inside a box.
- No text that shrinks to fit.
- Nothing tucked half behind something else.
