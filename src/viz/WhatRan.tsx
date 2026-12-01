import { ChevronRight } from 'lucide-react';
import type { CSSProperties } from 'react';
import type { SVal, Step } from '../engine/types';
import type { Explain } from './explain';
import { isValueSeg } from './explain';
import { isComposite, shortVal } from './values';
import './viz.css';

const ptrVar = (n: number) => `var(--c-pointer-${n})`;

/** Compact value with the same colouring as full values. */
export function ShortValue({ v }: { v: SVal }) {
  const cls = typeof v === 'number' ? 'v--num' : typeof v === 'string' ? 'v--str' : typeof v === 'boolean' || v === null ? 'v--kw' : isComposite(v) ? 'v--comp' : 'v--faint';
  return <span className={cls}>{shortVal(v)}</span>;
}

function Chip({ name, value, color, title }: { name?: string; value: SVal; color?: number; title?: string }) {
  return (
    <span className={`vchip${color ? ' vchip--ptr' : ''}`} style={color ? ({ '--c': ptrVar(color) } as CSSProperties) : undefined} title={title ?? name}>
      <ShortValue v={value} />
    </span>
  );
}

/** "What just ran": the current line with each variable replaced by its value, then what it came to. */
export function WhatRan({ ex, colors }: { ex: Explain; colors: Record<string, number> }) {
  const res = ex.result;
  const bool = res?.label === 'cond' && typeof res.value === 'boolean' ? (res.value ? 'true' : 'false') : null;
  return (
    <div className="ran" role="group" aria-label="What just ran">
      <div className="ran__main">
        <span className="ran__line">line {ex.line}</span>
        <code className="ran__code">
          {ex.segs.map((s, i) => (isValueSeg(s) ? <Chip key={i} name={s.name} value={s.value} color={s.color} /> : <span key={i}>{s.text}</span>))}
        </code>
        {res && (
          <>
            <span className="ran__arrow" aria-hidden>
              →
            </span>
            <span className={`ran__result${bool ? ` ran__result--${bool}` : ''}`}>
              <ShortValue v={res.value} />
            </span>
          </>
        )}
        {!res &&
          ex.assigned.map((a) => (
            <span key={a.name} className="ran__set">
              <span className="ran__setname" style={colors[a.name] ? ({ color: ptrVar(colors[a.name]) } as CSSProperties) : undefined}>
                {a.name}
              </span>
              =<Chip value={a.value} color={colors[a.name]} />
            </span>
          ))}
      </div>
      {(ex.hint || ex.returnedFrom) && (
        <div className="ran__hint">
          {ex.returnedFrom && (
            <span>
              {ex.returnedFrom.fn}({ex.returnedFrom.args.join(', ')}) returned <ShortValue v={ex.returnedFrom.value} />
              {ex.hint ? ' · ' : ''}
            </span>
          )}
          {ex.hint}
        </div>
      )}
    </div>
  );
}

/** `valid_palindrome › isChar("a")`, with the helper's return value when it returns. */
export function Crumbs({ step }: { step: Step }) {
  const returning = 'ret' in step;
  return (
    <nav className="crumbs" aria-label="Call stack">
      {step.stack.map((f, i) => {
        const last = i === step.stack.length - 1;
        const call = i === 0 ? f.fn : `${f.fn}(${(f.args ?? []).join(', ')})`;
        return (
          <span key={i} className={`crumbs__item${last ? ' crumbs__item--last' : ''}`}>
            {i > 0 && <ChevronRight aria-hidden />}
            <span>{last && returning && i > 0 ? f.fn : call}</span>
            {last && returning && i > 0 && (
              <span className="crumbs__ret">
                → <ShortValue v={step.ret} />
              </span>
            )}
          </span>
        );
      })}
    </nav>
  );
}
