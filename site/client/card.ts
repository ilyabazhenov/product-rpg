import type { Stat } from '../../src/core/types.ts';
import { BOX, floor, wall } from '../look.ts';
import { svgText } from './dom.ts';
import { cleanName, lookOf, type Hero } from './share.ts';

/** Картинка героя 1200×630 для соцсетей. false — браузер не смог её собрать. */
export async function picture(hero: Hero, stats: readonly Stat[], score: string, wounds: readonly boolean[] = []): Promise<boolean> {
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 1200;
    canvas.height = 630;
    const c = canvas.getContext('2d')!;
    c.fillStyle = wall(hero.hue);
    c.fillRect(0, 0, 1200, 630);
    c.fillStyle = floor(hero.hue);
    c.fillRect(0, 520, 1200, 110);
    const h = 560;
    const w = Math.round(h * BOX.w / BOX.h);
    const img = new Image();
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgText(lookOf(hero, stats, wounds), 'card', w, h, wall(hero.hue)))}`;
    await img.decode();
    c.drawImage(img, 40, 16, w, h);
    c.fillStyle = '#1b1c1e';
    const write = (text: string, y: number, size: number, weight: number): void => {
      let s = size;
      do { c.font = `${weight} ${s}px Golos, sans-serif`; s -= 2; } while (c.measureText(text).width > 560 && s > 20);
      c.fillText(text, 590, y);
    };
    const name = cleanName(hero.name);
    if (name) write(name, 220, 76, 800);
    write(score, name ? 300 : 260, name ? 48 : 64, name ? 500 : 800);
    write('ProductRPG', 590, 34, 800);
    const blob = await new Promise<Blob | null>((ok) => { canvas.toBlob(ok, 'image/png'); });
    if (!blob) return false;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'productrpg-hero.png';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
    return true;
  } catch { return false; }
}
