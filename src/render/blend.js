import { AddEquation, CustomBlending, OneFactor, OneMinusSrcAlphaFactor, ZeroFactor } from 'three';

// The frame's alpha channel marks solid geometry: opaque materials write 1, the
// sky writes 0, and light or smoke leave it alone. The final pass smooths edges
// only where that mask says there is one, so stars and thin lines, which are
// already anti-aliased by their own shaders, stay clean.
const keepMask = { blending: CustomBlending, blendEquation: AddEquation, blendSrcAlpha: ZeroFactor, blendDstAlpha: OneFactor, transparent: true, depthWrite: false };

export const LIGHT = { ...keepMask, blendSrc: OneFactor, blendDst: OneFactor };
export const SMOKE = { ...keepMask, blendSrc: OneFactor, blendDst: OneMinusSrcAlphaFactor };
