---
summary: "What the quiet-hours notice does when you open Stead inside your window: when it shows, what each action does, how long Open anyway lasts, and what it never reaches"
read_when:
  - you want to set a window in which Stead offers you a pause
  - the quiet-hours notice appeared and you need to know why, or how to get past it
  - you need to know whether quiet hours stop a Run, reach the assistant, or sync between devices
spec: quiet-hours
configured_by:
---

# Quiet hours

Quiet hours are one daily window that you set under Settings, Wellbeing. When
you open Stead inside the window, the web client covers the page with the
[quiet-hours notice](../glossary.md). The notice offers
a pause. It is friction and does not lock anything.

## The window

- An owner has at most one window. It has a start and an end, each on a
  15-minute step. The end is exclusive.
- An end before the start crosses midnight. A window from 23:00 to 07:00 runs
  from 23:00 until 07:00 the next day.
- The start and the end cannot be equal.
- The window is stored on your account, so it applies on every device. Each
  device reads its own clock. Stead stores no time zone.
- Switching the setting on sets 23:00 to 07:00. Switching it off deletes the
  window. Every change saves at once and shows a toast.

## When the notice shows

The notice covers any signed-in page, including a link to a Chat. It shows
when the page loads inside the window, when a hidden page becomes visible
again inside the window, and when you move to another page in Stead inside the
window. Hiding a page means switching tabs, minimizing the
window, or switching away from an installed app.

The page sets no timer. A window that begins while the page stays visible does
not interrupt you. The next return to the page, or the next move to another
page, shows the notice.

The notice never covers the Wellbeing page, so you can always adjust the
window. It never covers a public share. It does not show while the window
loads, when you have no window, or when the read fails.

## What the notice offers

- **Open Stead anyway** closes the notice. The page you opened is usable.
  The Escape key does not close the notice.
- **Adjust quiet hours** opens the Wellbeing page. It does not close the
  notice, so a different page shows the notice again.

On a phone the two actions sit at the bottom of the screen, within reach of
the thumb. From a tablet width up the notice is one centered group.

The heading and the subline come from the greeting lines. Stead draws a new
pair each time the notice shows, and uses the name you set in
Personalization, or the first word of your account name.

## How long Open anyway lasts

Open anyway lasts while the page stays visible, including when you move to
another page in Stead. Hiding the page ends it, and
a reload ends it. The next return inside the window shows the notice again.
The browser stores nothing about it.

## What quiet hours do not do

- They do not pause or cancel a Run. A Run that is active when the notice
  shows keeps going.
- They do not disable a tool or change stored data.
- They do not reach the assistant. The window, and the fact that quiet hours
  are on, appear in no system prompt, context item, tool result, or prompt
  receipt.
- They are not enforcement. Another client, a script, or a direct API call
  ignores the notice. The notice is a nudge for the person at the keyboard.
