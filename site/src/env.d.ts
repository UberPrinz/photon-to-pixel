/// <reference types="astro/client" />

declare module '*.glsl?raw' {
  const src: string;
  export default src;
}

declare module '*.yaml?raw' {
  const src: string;
  export default src;
}
