// Two corrections to three.js's standard material, both to keep the ship clean on
// ordinary screens, where its parts are only a few pixels wide.
const SPECULAR = 'vec3 totalSpecular = reflectedLight.directSpecular + reflectedLight.indirectSpecular;';
const COAT = '( clearcoatSpecularDirect + clearcoatSpecularIndirect ) * material.clearcoat;';
const OUTPUT = '#include <opaque_fragment>';
const EMISSIVE = '#include <emissivemap_fragment>';

// Sunlight glancing off a flat panel straight at the camera is hundreds of times
// brighter than anything else and would bloom into a white blot over the view.
// Highlights level off instead: faint ones barely change, none passes the limit.
// They also fade on the very outline of a curved part, where a grazing reflection
// narrower than a pixel would sparkle as loose dots.
export function softenGlare(materials) {
  for (const m of materials) {
    m.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader
        .replace(SPECULAR, `${SPECULAR}
	float facing = saturate( dot( normal, geometryViewDir ) );
	float inner = smoothstep( 0.0, 1.0, facing / ( 2.0 * fwidth( facing ) + 1e-4 ) );
	totalSpecular *= inner / ( 1.0 + max( totalSpecular.r, max( totalSpecular.g, totalSpecular.b ) ) / 1.5 );`)
        .replace(COAT, COAT.replace(';', ' * inner;'))
        .replace(OUTPUT, `outgoingLight = min( outgoingLight, vec3( 6.0 ) );
	${OUTPUT}`);
    };
  }
}

// Glowing tubes and beads burn at the core and fade toward their outline, so a
// very bright part never meets a dark one along a hard, jagged edge.
export function glowFromCore(materials) {
  for (const m of materials) {
    m.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace(EMISSIVE, `${EMISSIVE}
	float facing = saturate( dot( normal, normalize( vViewPosition ) ) );
	totalEmissiveRadiance *= mix( 0.1, 1.1, facing * facing );`);
    };
    m.customProgramCacheKey = () => 'glow-from-core';
  }
}
