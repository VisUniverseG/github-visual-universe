import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chartExportFilename, serializeStandaloneSvg, svgToPngBlob } from './chartExport.ts';

const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';
const canvasPrototype = HTMLCanvasElement.prototype;
const imagePrototype = HTMLImageElement.prototype;
const originalGetContext = Object.getOwnPropertyDescriptor(canvasPrototype, 'getContext');
const originalToBlob = Object.getOwnPropertyDescriptor(canvasPrototype, 'toBlob');
const originalImageSource = Object.getOwnPropertyDescriptor(imagePrototype, 'src');
const originalNaturalWidth = Object.getOwnPropertyDescriptor(imagePrototype, 'naturalWidth');
const originalNaturalHeight = Object.getOwnPropertyDescriptor(imagePrototype, 'naturalHeight');

let context: CanvasRenderingContext2D | null;
let pngBlob: Blob | null;
let imageResult: 'load' | 'error';
let imageSources: string[];
let canvasInstances: HTMLCanvasElement[];
let canvasSizeDuringEncode: { readonly width: number; readonly height: number } | null;
let scale: ReturnType<typeof vi.fn>;
let drawImage: ReturnType<typeof vi.fn>;

function makeSvg(): SVGSVGElement {
  const svg = document.createElementNS(SVG_NAMESPACE, 'svg');
  svg.setAttribute('viewBox', '0 0 640 240');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', 'Weekly commit activity chart');
  const title = document.createElementNS(SVG_NAMESPACE, 'title');
  title.textContent = 'Weekly commit activity';
  svg.append(title);
  return svg;
}

function restoreDescriptor(
  target: object,
  name: PropertyKey,
  descriptor: PropertyDescriptor | undefined,
): void {
  if (descriptor === undefined) Reflect.deleteProperty(target, name);
  else Object.defineProperty(target, name, descriptor);
}

beforeEach(() => {
  scale = vi.fn();
  drawImage = vi.fn();
  context = {
    scale,
    drawImage,
  } as unknown as CanvasRenderingContext2D;
  pngBlob = new Blob(['png bytes'], { type: 'image/png' });
  imageResult = 'load';
  imageSources = [];
  canvasInstances = [];
  canvasSizeDuringEncode = null;

  Object.defineProperty(canvasPrototype, 'getContext', {
    configurable: true,
    value: function getContext() {
      return context;
    },
  });
  Object.defineProperty(canvasPrototype, 'toBlob', {
    configurable: true,
    value: function toBlob(this: HTMLCanvasElement, callback: BlobCallback) {
      canvasInstances.push(this);
      canvasSizeDuringEncode = { width: this.width, height: this.height };
      callback(pngBlob);
    },
  });
  Object.defineProperty(imagePrototype, 'src', {
    configurable: true,
    get(this: HTMLImageElement) {
      return imageSources[0] ?? '';
    },
    set(this: HTMLImageElement, value: string) {
      imageSources.push(value);
      if (value !== '') {
        queueMicrotask(() => {
          this.dispatchEvent(new Event(imageResult));
        });
      }
    },
  });
  Object.defineProperty(imagePrototype, 'naturalWidth', {
    configurable: true,
    get: () => (imageResult === 'load' ? 640 : 0),
  });
  Object.defineProperty(imagePrototype, 'naturalHeight', {
    configurable: true,
    get: () => (imageResult === 'load' ? 240 : 0),
  });
});

afterEach(() => {
  restoreDescriptor(canvasPrototype, 'getContext', originalGetContext);
  restoreDescriptor(canvasPrototype, 'toBlob', originalToBlob);
  restoreDescriptor(imagePrototype, 'src', originalImageSource);
  restoreDescriptor(imagePrototype, 'naturalWidth', originalNaturalWidth);
  restoreDescriptor(imagePrototype, 'naturalHeight', originalNaturalHeight);
  document.head.replaceChildren();
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe('serializeStandaloneSvg', () => {
  it('preserves labels and viewBox while resolving classes and theme variables', () => {
    const style = document.createElement('style');
    style.textContent =
      ':root { --chart-color: #123456; } .chart .bar { fill: var(--chart-color); } .chart text { fill: #222222; font-size: 12px; }';
    document.head.append(style);

    const svg = makeSvg();
    svg.classList.add('chart');
    const rect = document.createElementNS(SVG_NAMESPACE, 'rect');
    rect.classList.add('bar');
    rect.setAttribute('width', '40');
    rect.setAttribute('height', '20');
    svg.append(rect);
    document.body.append(svg);

    const exported = serializeStandaloneSvg(svg);
    const documentSvg = new DOMParser().parseFromString(exported, 'image/svg+xml');
    const root = documentSvg.documentElement;
    const exportedRect = root.querySelector('rect');

    expect(root.getAttribute('viewBox')).toBe('0 0 640 240');
    expect(root.getAttribute('width')).toBe('640');
    expect(root.getAttribute('height')).toBe('240');
    expect(root.getAttribute('aria-label')).toBe('Weekly commit activity chart');
    expect(root.querySelector('title')?.textContent).toBe('Weekly commit activity');
    expect(exportedRect?.getAttribute('fill')).toContain('123456');
    expect(root.querySelector('.bar')).toBeNull();
    expect(root.querySelector('style')).toBeNull();
    expect(exported).not.toContain('var(--');
  });

  it('bakes the active light or dark theme color into standalone SVG output', () => {
    const style = document.createElement('style');
    style.textContent =
      '.theme-light { --chart-color: #0969da; --surface: #ffffff; --border: #aaaaaa; } .theme-dark { --chart-color: #4493f8; --surface: #222222; --border: #555555; } .chart { background-color: var(--surface); border: 1px solid var(--border); border-radius: 6px; } .bar { fill: var(--chart-color); }';
    document.head.append(style);

    const surfaceColors: string[] = [];
    for (const [theme, color, surface] of [
      ['theme-light', '#0969da', '#ffffff'],
      ['theme-dark', '#4493f8', '#222222'],
    ] as const) {
      const svg = makeSvg();
      svg.classList.add(theme, 'chart');
      const rect = document.createElementNS(SVG_NAMESPACE, 'rect');
      rect.classList.add('bar');
      svg.append(rect);
      document.body.append(svg);

      const exported = new DOMParser().parseFromString(
        serializeStandaloneSvg(svg),
        'image/svg+xml',
      ).documentElement;
      const rects = exported.querySelectorAll('rect');
      expect(rects).toHaveLength(2);
      expect(rects[0]?.getAttribute('fill')).toContain(surface.slice(1));
      expect(rects[1]?.getAttribute('fill')).toContain(color.slice(1));
      surfaceColors.push(rects[0]?.getAttribute('fill') ?? '');
    }
    expect(surfaceColors[0]).not.toBe(surfaceColors[1]);
  });

  it('rejects invalid viewBoxes and external SVG resources', () => {
    const invalid = makeSvg();
    invalid.removeAttribute('viewBox');
    expect(() => serializeStandaloneSvg(invalid)).toThrow(/valid, positive viewBox/);

    const external = makeSvg();
    const image = document.createElementNS(SVG_NAMESPACE, 'image');
    image.setAttribute('href', 'https://example.test/chart.png');
    external.append(image);
    expect(() => serializeStandaloneSvg(external)).toThrow(/unsupported embedded content/);
  });
});

describe('svgToPngBlob', () => {
  it('loads a CSP-compatible data URL and renders a sharp 3x PNG with cleanup', async () => {
    const svg = makeSvg();
    const blob = await svgToPngBlob(svg);

    expect(blob).toBe(pngBlob);
    expect(blob.type).toBe('image/png');
    expect(scale).toHaveBeenCalledWith(3, 3);
    expect(drawImage).toHaveBeenCalledWith(expect.any(HTMLImageElement), 0, 0, 640, 240);
    expect(canvasSizeDuringEncode).toEqual({ width: 1920, height: 720 });
    expect(imageSources[0]).toMatch(/^data:image\/svg\+xml;charset=utf-8,/);
    expect(imageSources[0]).not.toContain('blob:');
    expect(imageSources[imageSources.length - 1]).toBe('');
    expect(canvasInstances[0]?.width).toBe(0);
    expect(canvasInstances[0]?.height).toBe(0);
  });

  it('reports image loading, missing canvas, null encoding, and invalid PNG failures', async () => {
    imageResult = 'error';
    await expect(svgToPngBlob(makeSvg())).rejects.toThrow(/could not load the chart SVG image/);
    expect(imageSources[imageSources.length - 1]).toBe('');

    imageResult = 'load';
    context = null;
    await expect(svgToPngBlob(makeSvg())).rejects.toThrow(/could not create a 2D canvas context/);

    context = {
      scale: vi.fn(),
      drawImage: vi.fn(),
    } as unknown as CanvasRenderingContext2D;
    pngBlob = null;
    await expect(svgToPngBlob(makeSvg())).rejects.toThrow(/could not encode the chart as PNG/);

    pngBlob = new Blob([], { type: 'image/png' });
    await expect(svgToPngBlob(makeSvg())).rejects.toThrow(/empty or invalid PNG/);
  });

  it('handles unavailable image and canvas APIs and drawing errors', async () => {
    vi.stubGlobal('Image', undefined);
    await expect(svgToPngBlob(makeSvg())).rejects.toThrow(/does not support SVG image loading/);
    vi.unstubAllGlobals();

    Object.defineProperty(canvasPrototype, 'toBlob', {
      configurable: true,
      value: undefined,
    });
    await expect(svgToPngBlob(makeSvg())).rejects.toThrow(/does not support PNG canvas export/);

    Object.defineProperty(canvasPrototype, 'toBlob', {
      configurable: true,
      value: function toBlob(callback: BlobCallback) {
        callback(pngBlob);
      },
    });
    context = {
      scale: () => {
        throw new Error('Canvas scaling failed.');
      },
      drawImage: vi.fn(),
    } as unknown as CanvasRenderingContext2D;
    await expect(svgToPngBlob(makeSvg())).rejects.toThrow('Canvas scaling failed.');
  });
});

describe('chartExportFilename', () => {
  it('uses a bounded safe filename and the requested image extension', () => {
    expect(chartExportFilename('octo/alpha', 'Release report', 'svg')).toBe(
      'octo-alpha-Release-report-development-activity-weekly-commit-activity.svg',
    );
    const longName = chartExportFilename('x'.repeat(200), 'y'.repeat(200), 'png');
    expect(longName.length).toBeLessThanOrEqual(120);
    expect(longName).toMatch(/\.png$/);
    expect(longName).not.toMatch(/[<>:"/\\|?*]/);
  });
});
