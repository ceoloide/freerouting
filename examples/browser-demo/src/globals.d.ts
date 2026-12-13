import type { DetailedHTMLProps, HTMLAttributes } from 'react';

type CustomElement<Attributes> = DetailedHTMLProps<
  HTMLAttributes<HTMLElement>,
  HTMLElement
> &
  Attributes;

declare global {
  // KiCanvas custom elements, loaded from public/vendor/kicanvas/kicanvas.js.
  namespace JSX {
    interface IntrinsicElements {
      'kicanvas-embed': CustomElement<{
        controls?: 'none' | 'basic' | 'full';
        controlslist?: string;
        theme?: string;
      }>;
      'kicanvas-source': CustomElement<{ type?: 'board' | 'schematic' }>;
    }
  }

  // CheerpJ 5 runtime, loaded from its CDN by index.html.
  function cheerpjInit(options: {
    version: number;
    status: 'none' | 'default' | 'splash';
    natives: Record<string, (...args: never[]) => unknown>;
  }): Promise<void>;
  // Java packages and classes, resolved lazily by CheerpJ.
  function cheerpjRunLibrary(classPath: string): Promise<any>;
}

export {};
