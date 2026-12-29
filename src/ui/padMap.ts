import { buttonName, type PadButton, type PadFamily } from '../input/pad'

type Named = PadButton | 'lt' | 'rt'

/** The viewer's buttons, in the order a coach reaches for them. */
export function padMap(family: PadFamily): { keys: string; does: string }[] {
  const name = (...buttons: Named[]) => buttons.map((b) => buttonName(family, b)).join(' / ')
  return [
    { keys: 'Left stick', does: 'Move your player' },
    { keys: 'Right stick', does: 'Look around' },
    { keys: name('south'), does: 'Play or pause' },
    { keys: name('lt'), does: 'Hold to rewind' },
    { keys: name('rt'), does: 'Hold to fast forward' },
    { keys: name('lb', 'rb'), does: 'Previous or next play' },
    { keys: name('west'), does: 'Replay from the start' },
    { keys: name('east'), does: 'Back to the drawn route' },
    { keys: name('north'), does: 'Change camera' },
    { keys: 'D-pad left / right', does: 'Step back or ahead' },
    { keys: 'D-pad up', does: 'Next player on his side' },
    { keys: 'D-pad down', does: 'Nearest opponent' },
    { keys: `${name('ls')} or ${name('view')}`, does: 'Slow motion on or off' },
    { keys: name('rs'), does: 'Look straight ahead' },
    { keys: name('menu'), does: 'Show or hide this' },
  ]
}
