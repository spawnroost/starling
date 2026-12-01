import { Pause, Play, SkipBack, SkipForward, StepBack, StepForward } from 'lucide-react';
import { IconButton, Select, Slider } from '../design';
import { SPEEDS } from './usePlayer';
import type { PlayerState } from './usePlayer';
import './player.css';

export function Player({ p }: { p: PlayerState }) {
  const empty = p.total === 0;
  return (
    <div className="player">
      <div className="player__btns">
        <IconButton label="First step" icon={<SkipBack />} onClick={p.first} disabled={empty || p.index === 0} />
        <IconButton label="Step back" kbd="←" icon={<StepBack />} onClick={() => p.step(-1)} disabled={empty || p.index === 0} />
        <IconButton label={p.playing ? 'Pause' : 'Play'} kbd="Space" tone="solid" icon={p.playing ? <Pause /> : <Play />} onClick={p.toggle} disabled={empty} />
        <IconButton label="Step forward" kbd="→" icon={<StepForward />} onClick={() => p.step(1)} disabled={empty || p.index >= p.total - 1} />
        <IconButton label="Last step" icon={<SkipForward />} onClick={p.last} disabled={empty || p.index >= p.total - 1} />
      </div>
      <div className="player__scrub">
        <Slider label="Timeline" value={p.index} min={0} max={Math.max(0, p.total - 1)} onChange={p.seek} disabled={empty} />
      </div>
      <span className="player__count">{empty ? '0 / 0' : `${p.index + 1} / ${p.total}`}</span>
      <Select
        size="sm"
        up
        align="right"
        label="Playback speed"
        value={String(p.speed)}
        onChange={(v) => p.setSpeed(Number(v))}
        options={SPEEDS.map((s) => ({ value: String(s), label: `${s}x` }))}
      />
    </div>
  );
}
