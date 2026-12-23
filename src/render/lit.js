// Sunlight glancing off a flat panel straight at the camera is hundreds of times
// brighter than anything else and would bloom into a white blot over the view.
// Highlights level off instead: faint ones barely change, none passes the limit.
const SPECULAR = 'vec3 totalSpecular = reflectedLight.directSpecular + reflectedLight.indirectSpecular;';
const OUTPUT = '#include <opaque_fragment>';

function patch(shader) {
  shader.fragmentShader = shader.fragmentShader
    .replace(SPECULAR, `${SPECULAR}
	totalSpecular /= 1.0 + max( totalSpecular.r, max( totalSpecular.g, totalSpecular.b ) ) / 1.5;`)
    .replace(OUTPUT, `outgoingLight = min( outgoingLight, vec3( 6.0 ) );
	${OUTPUT}`);
}

export function softenGlare(materials) {
  for (const m of materials) m.onBeforeCompile = patch;
}
