/** One spring preset for movement and one short fade for value changes (see tokens.css). */
export const SPRING = { type: 'spring', stiffness: 420, damping: 36, mass: 0.8 } as const;
export const FADE = { duration: 0.18, ease: [0.2, 0, 0, 1] } as const;
