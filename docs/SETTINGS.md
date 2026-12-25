# Settings

Click the battery button in the toolbar.

| Setting | What it does |
| --- | --- |
| Style: **Address bar** | The default for new installs. The browser stays neutral and only the address field and the outline of the active tab take the battery's colour. The field takes on more of the colour as the battery gets low. From about 30% down the colour also spreads to the active tab and the toolbar. |
| Style: **Gauge** | The older, louder look. The tab strip fills up to your charge level, and the active tab is solid colour. |
| Style: **Alert only** | Neutral, apart from a thin level line along the top, until the battery gets low. Then the full colour. |
| Fill the tab strip to the battery level | Gauge and Alert only. The strip fills to your level with a bright edge, and a thin ten-cell line runs along the top of the window. Turn it off for one even colour across the strip. |
| Colours | **Green to red**, or **Colour-blind safe** (neutral to orange). If blue and green look alike to you (tritanopia), choose Colour-blind safe: in the other palette "charging" and "healthy" are hard to tell apart. |
| Appearance | Follow the system's light or dark mode, or force one. |
| Tint strength | How strongly the battery colour tints the browser. |
| Flash when the battery drops to 20% and 10% | A one-second brighter flash. It stays off when your system asks for reduced motion. |
| Low-battery notifications | Off by default. Useful when the toolbar is hidden, for example in full screen. **Critical** warns at 10% or 30 minutes left, and again every 15 minutes. **20% + 10%** also warns at 20% or 60 minutes left. Clicking a notification stops the repeats for 30 minutes, and plugging in starts over. Firefox asks for permission when you turn this on. |
| Show percentage on the toolbar button | The number on the button. |
| Tint Firefox with the battery colour | Turn it off to pause the colours. The button and popup keep working. |

## Colours

- Charging is blue from 30% up. Below that you see the colour of the actual level, so a nearly empty battery on a charger still looks urgent.
- Plugged in but not charging also shows the actual level.
- **Little time left** makes the colour more urgent. Between 2.5 hours and 30 minutes left it moves smoothly towards orange and red, slowly at first, and in the last 100 minutes it also gets stronger. So 40% can look orange when something is draining the battery fast. The number and the gauge still show the real level.
- **Low Power Mode** (Battery Saver, power saver) makes the colour a little stronger. It does not change the number.
- Time left and Low Power Mode count only while you are on battery.

## The button

- **?** The helper isn't installed or isn't answering. Click it for the install command, run it, then press **Try again**.
- **-** This computer has no battery. There is nothing to fix, and your own theme stays. A desktop on a UPS counts as no battery on macOS and Linux.
- **!** The helper is too old for this version of the add-on. Run the install command again, then press **Try again**.

## Your own theme

While the colours are on, Address Bar Battery takes the place of your Firefox theme. If you choose another theme, it pauses itself and leaves yours alone; the popup has a Resume button.

When you pause or remove it, Firefox shows its default look, even if you had a colour theme before. Turn your theme off and on again in Add-ons and Themes to get it back. Firefox works this way for every add-on that changes the theme.
