// The tour's hand on a working mechanism. It uses only what a visitor has:
// controls() and act(). By default it presses the suggested (`next`) control,
// holding a hold button until that is disabled or its time is up.

const SETTLE = 1.5; // seconds to look at the thing before touching it
const GAP = 2; // seconds between one action and the next

const suggested = (cs) => cs.find((c) => c.next && c.enabled !== false);
const usable = (cs, id) => cs.find((c) => c.id === id && c.enabled !== false);

// Per mechanism, where the default is not enough:
//   stay   seconds the tour spends in the room
//   gap    seconds between actions
//   hold   longest each hold button is kept down
//   pick   the control to use now, or nothing to wait (done: ids already used on this visit)
//   leave  a control to press as the tour moves on, so nothing is left running
const PLANS = {
  alarm: {
    stay: 26,
    // ring, watch the garrison turn out and the gates drop, then stand down
    pick: (cs, done, since) => {
      const c = suggested(cs);
      if (done.has('stand') || (c?.id === 'stand' && done.has('ring') && since < 14)) return null;
      return c;
    },
    leave: (m) => m.ringing && 'stand',
  },
  butts: { stay: 18, gap: 2.5, hold: { draw: 1.6 } }, // 1.6 s is a good full draw
  hoist: {
    stay: 24,
    // open and wind the cask up, then lower it again
    pick: (cs, done) => (done.has('up') && done.has('down') ? null : suggested(cs) ?? usable(cs, 'up') ?? usable(cs, 'down')),
  },
  oven: { stay: 30, gap: 1 },
  signal: {
    stay: 16,
    gap: 4,
    // found already burning, it is put out so that it can be seen being lit
    pick: (cs, done) => suggested(cs) ?? (done.has('toggle') ? null : usable(cs, 'toggle')),
  },
  spit: {
    stay: 20,
    hold: { turn: 7 },
    // turn it by hand, then give the crank back to the boy
    pick: (cs, done) => (!done.has('turn') ? usable(cs, 'turn') : done.has('boy') ? null : suggested(cs)),
  },
  tap: {
    stay: 20,
    gap: 2.5, // long enough for the unvented cask to glug and stop
    pick: (cs, done) => (done.has('faucet') && done.has('jug') ? null : suggested(cs)),
    leave: (m) => m.open && 'faucet',
  },
  windlass: {
    stay: 28,
    // (a bucket left part way down has no suggested control: let it down)
    pick: (cs, done) => (done.has('pour') ? null : suggested(cs) ?? (done.has('lower') ? null : usable(cs, 'lower'))),
  },
};

export class TourOperator {
  constructor(mech) {
    this.mech = mech;
    this.plan = PLANS[mech.id] ?? {};
    this.stay = this.plan.stay;
    this.time = 0; // since the camera arrived
    this.since = 0; // since the last action
    this.held = null; // id of the hold button being held
    this.done = new Set();
  }

  update(dt) {
    this.time += dt;
    this.since += dt;
    const { plan, mech } = this;
    if (this.held) {
      if (!usable(mech.controls(), this.held) || this.since >= (plan.hold?.[this.held] ?? Infinity)) this.release();
      return;
    }
    if (this.time < SETTLE || (this.done.size && this.since < (plan.gap ?? GAP))) return;
    const c = plan.pick ? plan.pick(mech.controls(), this.done, this.since) : suggested(mech.controls());
    if (!c) return;
    this.done.add(c.id);
    this.since = 0;
    if (c.hold) {
      this.held = c.id;
      mech.act(c.id, true);
    } else mech.act(c.id);
  }

  /** Let go of a held button (at once, when the visitor takes over). */
  release() {
    if (!this.held) return;
    const id = this.held;
    this.held = null;
    this.since = 0;
    this.mech.act(id, false);
  }

  /** The tour is moving on: let go, and tidy away anything that would run on. */
  leave() {
    this.release();
    const id = this.plan.leave?.(this.mech);
    if (id) this.mech.act(id);
  }
}
