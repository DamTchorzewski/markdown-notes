// Feature check for the WebGL map of links (M8).

/** True when the browser gives a WebGL context (some VMs and old GPUs do not). */
export function hasWebGL(): boolean {
  try {
    const canvas = document.createElement("canvas");
    return Boolean(canvas.getContext("webgl2") ?? canvas.getContext("webgl"));
  } catch {
    return false;
  }
}
