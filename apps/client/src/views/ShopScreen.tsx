/**
 * The bike shop: change how you and your bike look. It opens when you ride down
 * its lane and the bike stops at the door (docs/world.md), and closes when you ride off. Things unlock with
 * career level; tapping a locked one tries it on without buying it.
 */
import { signal, useSignal } from '@preact/signals';
import { useEffect, useRef } from 'preact/hooks';
import { atShop, DEFAULT_JERSEY_COLOUR, lookItem, LOOKS, riderLook, type LookItem, type LookSlot, type RiderLook, type RideSnapshot } from '@wattska/core';
import { useFollow } from '../derny/DernyView.tsx';
import type { Follow } from '../derny/follow.ts';
import { careerLevel, leaveShop, log, profile, profileIsDefault, refreshLevel, rideLevel, saveProfile } from '../store.ts';
import type { Turntable as TurntableScene } from './chase/turntable.ts';

export const shopOpen = signal(false);

/** Faster than this, the rider has set off. */
const MOVING_MS = 1;

/** Outside a shop and standing still: the shop's name, else null. */
export function shopHere(s: RideSnapshot | null): string | null {
  const shop = s?.nav?.shop;
  if (!s || !shop || !atShop(shop)) return null;
  return s.state === 'ready' || s.state === 'paused' || (s.state === 'riding' && s.speedMs < MOVING_MS) ? shop.name : null;
}

/** Go in when a moving rider stops at a shop; come out when they ride on. */
export function useShopDoor(s: RideSnapshot | null): void {
  const moved = useRef(false);
  const here = shopHere(s);
  const moving = s?.state === 'riding' && s.speedMs >= MOVING_MS;
  useEffect(() => {
    if (moving) moved.current = true;
    if (!here) shopOpen.value = false;
    else if (moved.current) {
      moved.current = false;
      shopOpen.value = true;
    }
  }, [here, moving]);
  useEffect(() => () => void (shopOpen.value = false), []);
}

/** Wait this long for the derny's turntable, or for it to catch up with a new look, before drawing it here (ms). */
const PATIENCE_MS = 4000;

/** The rider on a turntable: drawn by the derny while its picture is coming, else here. */
function Preview({ look }: { look: RiderLook }) {
  const follow = useFollow();
  /** Only if its picture was already coming: nobody is kept waiting for one to start. */
  const ask = useSignal(!!follow?.coming);
  useEffect(() => {
    if (!follow || !ask.value) return;
    const id = setInterval(() => {
      if (!follow.coming || follow.shopOwedMs > PATIENCE_MS) ask.value = false;
    }, 250);
    return () => {
      clearInterval(id);
      follow.shop(null);
    };
  }, [follow, ask.value]);
  return follow && ask.value ? <TheirTable follow={follow} look={look} /> : <Turntable look={look} />;
}

function TheirTable({ follow, look }: { follow: Follow; look: RiderLook }) {
  const ref = useRef<HTMLVideoElement>(null);
  const key = JSON.stringify(look);
  /** The shape of the box, to the nearest twentieth: enough for the rider to fill it. */
  const shape = useSignal(0);
  useEffect(() => {
    const v = ref.current!;
    const measure = () => void (shape.value = Math.round((v.clientWidth / Math.max(1, v.clientHeight)) * 20) / 20);
    const sized = new ResizeObserver(measure);
    sized.observe(v);
    measure();
    // The road's own video is out of sight behind the shop, where a browser may stop showing it frames.
    let gone = false;
    v.requestVideoFrameCallback(function onFrame() {
      if (gone) return;
      follow.frame();
      v.requestVideoFrameCallback(onFrame);
    });
    const stop = follow.stream.subscribe((s) => {
      v.srcObject = s;
      if (s) void v.play().catch(() => {});
    });
    return () => {
      gone = true;
      sized.disconnect();
      stop();
    };
  }, [follow]);
  useEffect(() => {
    if (shape.value) follow.shop({ look, shape: shape.value });
  }, [follow, key, shape.value]);
  return (
    <div class="turntable theirs">
      <video ref={ref} muted playsInline autoPlay disablePictureInPicture style={{ opacity: follow.inShop.value ? 1 : 0 }} />
      {!follow.inShop.value && <p class="hint">Getting the picture…</p>}
    </div>
  );
}

function Turntable({ look }: { look: RiderLook }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const table = useRef<TurntableScene | null>(null);
  const now = useRef(look);
  now.current = look;
  useEffect(() => {
    let gone = false;
    import('./chase/turntable.ts')
      .then((m) => {
        if (!gone && ref.current) table.current = new m.Turntable(ref.current, now.current);
      })
      .catch((e) => log(`bike shop preview unavailable: ${(e as Error).message}`));
    return () => {
      gone = true;
      table.current?.dispose();
      table.current = null;
    };
  }, []);
  const key = JSON.stringify(look);
  useEffect(() => table.current?.setLook(look), [key]);
  return <canvas ref={ref} class="turntable" />;
}

function Swatch({ slot, item, jersey }: { slot: LookSlot; item: LookItem; jersey: string }) {
  // A jersey shows its own colour with the trim's inside it.
  return (
    <span class="swatch" style={{ background: slot === 'jersey' ? jersey : item.colour }}>
      {slot === 'jersey' && item.colour && <i style={{ background: item.colour }} />}
    </span>
  );
}

export function ShopScreen({ name }: { name: string }) {
  const level = Math.max(careerLevel.value, rideLevel.value);
  /** A locked item being tried on. */
  const trying = useSignal<{ slot: LookSlot; item: LookItem } | null>(null);
  const p = profile.value;
  const jersey = p.jerseyColour ?? DEFAULT_JERSEY_COLOUR;
  useEffect(() => {
    void refreshLevel();
  }, []);
  const close = () => {
    shopOpen.value = false;
    leaveShop(); // the bike was held at the door
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const t = trying.value;
  const shown = riderLook(t ? { ...p, look: { ...p.look, [t.slot]: t.item.id } } : p);
  const save = (patch: Partial<typeof p>) => {
    trying.value = null;
    void saveProfile({ ...profile.value, ...patch });
  };
  return (
    <div class="shop" role="dialog" aria-label={name}>
      <header>
        <h2>{name}</h2>
        <span class="pill">Level {level}</span>
        <button class="primary" onClick={close}>
          Back to the road
        </button>
      </header>
      <div class="shop-body">
        <div class="shop-look">
          <Preview look={shown} />
          <p class="hint" role="status">
            {t ? `Trying on: ${t.item.name} (${LOOKS.find((s) => s.id === t.slot)!.name.toLowerCase()}). Unlocks at level ${t.item.level}.` : 'Looks only: nothing here changes your speed.'}
          </p>
        </div>
        {profileIsDefault.value ? (
          <p class="warn">Set your weight and height in Settings first, then come back to change your look.</p>
        ) : (
          <div class="shop-stock">
            <label>
              Jersey colour
              <input type="color" value={jersey} onChange={(e) => save({ jerseyColour: (e.target as HTMLInputElement).value })} />
            </label>
            {LOOKS.map((s) => {
              const on = t?.slot === s.id ? t.item : lookItem(p.look, s.id);
              return (
                <fieldset key={s.id}>
                  <legend>{s.name}</legend>
                  {s.items.map((i) => {
                    // Something you already have on stays yours.
                    const locked = i.level > level && lookItem(p.look, s.id) !== i;
                    return (
                      <button
                        key={i.id}
                        class={`stock${on === i ? ' on' : ''}${locked ? ' locked' : ''}`}
                        aria-pressed={on === i}
                        onClick={() => (locked ? (trying.value = { slot: s.id, item: i }) : save({ look: { ...profile.value.look, [s.id]: i.id } }))}
                      >
                        <Swatch slot={s.id} item={i} jersey={jersey} /> {i.name}
                        {locked && <span class="lock">🔒 Level {i.level}</span>}
                      </button>
                    );
                  })}
                </fieldset>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
