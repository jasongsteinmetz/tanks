// Reloading, heat, smoke and repairs. The browser predicts these with the same code.

import { Btn, DT, Part, Shell, SPECS, START_SMOKE, TankClass } from './config.ts';
import { clamp } from './math.ts';

export interface Arms {
  /** Seconds until the gun is ready. */
  reload: number;
  /** Shell in the gun. */
  type: Shell;
  ap: number;
  he: number;
  smoke: number;
  smokeWait: number;
  mgHeat: number;
  mgHot: boolean;
  mgWait: number;
  /** Repair progress from 0 to 1, and seconds until the next one is allowed. */
  repair: number;
  repairWait: number;
  /** Repairs of the hull that are left. Broken parts can always be mended. */
  mends: number;
}

export const Act = { None: 0, Fire: 1, Mg: 2, Smoke: 4, Repaired: 8 } as const;

export const REPAIR_SECONDS = 4;
export const REPAIR_WAIT = 22;
/** A repair mends the hull only below this share, so that a scratch does not use one up. */
export const MEND_BELOW = 0.9;
/** Each repair of the hull gives this share of the one before. */
export const MEND_FADE = 0.7;
export const MG_INTERVAL = 0.1;
export const SWITCH_SECONDS = 2.6;

export function newArms(cls: TankClass = TankClass.Player): Arms {
  const { ap, he } = SPECS[cls]!;
  return {
    reload: 0, type: Shell.Ap, ap, he, smoke: START_SMOKE, smokeWait: 0,
    mgHeat: 0, mgHot: false, mgWait: 0, repair: 0, repairWait: 0, mends: 0,
  };
}

/** Advances one tick and returns what happened, as bits of Act. */
export function stepArms(cls: TankClass, a: Arms, parts: number, buttons: number, speed: number, hurt: boolean): number {
  let act: number = Act.None;
  const wanted = buttons & Btn.He ? Shell.He : Shell.Ap;
  if (wanted !== a.type && (wanted === Shell.He ? a.he : a.ap) > 0) {
    a.type = wanted;
    a.reload = Math.max(a.reload, SWITCH_SECONDS);
  }
  const left = a.type === Shell.He ? a.he : a.ap;
  if (a.reload > 0) a.reload = Math.max(0, a.reload - DT * (parts & Part.Gun ? 0.6 : 1));
  else if (buttons & Btn.Fire && left > 0) {
    if (a.type === Shell.He) a.he--;
    else a.ap--;
    a.reload = SPECS[cls]!.reload;
    act |= Act.Fire;
  }

  a.mgWait = Math.max(0, a.mgWait - DT);
  a.mgHeat = clamp(a.mgHeat - DT * (a.mgHot ? 0.3 : 0.22), 0, 1);
  if (a.mgHot && a.mgHeat < 0.25) a.mgHot = false;
  if (buttons & Btn.Mg && !a.mgHot && a.mgWait === 0) {
    a.mgWait = MG_INTERVAL;
    a.mgHeat += 0.042;
    if (a.mgHeat >= 1) a.mgHot = true;
    act |= Act.Mg;
  }

  a.smokeWait = Math.max(0, a.smokeWait - DT);
  if (buttons & Btn.Smoke && a.smoke > 0 && a.smokeWait === 0) {
    a.smoke--;
    a.smokeWait = 8;
    act |= Act.Smoke;
  }

  a.repairWait = Math.max(0, a.repairWait - DT);
  if (buttons & Btn.Repair && a.repairWait === 0 && Math.abs(speed) < 0.6 && (parts !== 0 || (hurt && a.mends > 0))) {
    a.repair += DT / REPAIR_SECONDS;
    if (a.repair >= 1) {
      a.repair = 0;
      a.repairWait = REPAIR_WAIT;
      act |= Act.Repaired;
    }
  } else {
    a.repair = 0;
  }
  return act;
}

export function resupply(cls: TankClass, a: Arms): void {
  const { ap, he } = SPECS[cls]!;
  a.ap = Math.min(ap, a.ap + 12);
  a.he = Math.min(he, a.he + 8);
  a.smoke = Math.min(START_SMOKE, a.smoke + 1);
}
