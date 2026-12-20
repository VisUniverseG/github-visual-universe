import { safeCsvFilename } from './csvExport.ts';

const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';
const PNG_SCALE = 3;
const PRESENTATION_PROPERTIES = [
  'color',
  'fill',
  'fill-opacity',
  'fill-rule',
  'stroke',
  'stroke-dasharray',
  'stroke-dashoffset',
  'stroke-linecap',
  'stroke-linejoin',
  'stroke-miterlimit',
  'stroke-opacity',
  'stroke-width',
  'opacity',
  'font-family',
  'font-size',
  'font-style',
  'font-weight',
  'letter-spacing',
  'text-anchor',
  'dominant-baseline',
  'shape-rendering',
  'visibility',
] as const;

interface SvgDimensions {
  readonly width: number;
  readonly height: number;
  readonly viewBox: string;
}

function getSvgDimensions(svg: SVGSVGElement): SvgDimensions {
  const viewBox = svg.getAttribute('viewBox');
  const values = viewBox
    ?.trim()
    .split(/[\s,]+/)
    .map(Number);
  if (
    viewBox === null ||
    values === undefined ||
    values.length !== 4 ||
    !values.every(Number.isFinite) ||
    (values[2] ?? 0) <= 0 ||
    (values[3] ?? 0) <= 0
  ) {
    throw new Error('Chart SVG must have a valid, positive viewBox.');
  }
  return { viewBox, width: values[2] ?? 0, height: values[3] ?? 0 };
}

function resolveCssVariables(element: SVGElement, value: string): string {
  let resolved = value;
  for (let attempt = 0; attempt < 4 && resolved.includes('var('); attempt += 1) {
    const elementStyle = window.getComputedStyle(element);
    const rootStyle = window.getComputedStyle(document.documentElement);
    const previous = resolved;
    resolved = resolved.replace(
      /var\(\s*(--[\w-]+)(?:\s*,\s*([^()]+))?\s*\)/g,
      (reference, name: string, fallback: string | undefined) =>
        elementStyle.getPropertyValue(name).trim() ||
        rootStyle.getPropertyValue(name).trim() ||
        fallback?.trim() ||
        reference,
    );
    if (resolved === previous) break;
  }
  if (resolved.includes('var(')) {
    throw new Error('Chart SVG depends on an unresolved CSS custom property.');
  }
  return resolved;
}

function applyStandaloneStyles(source: SVGElement, target: SVGElement): void {
  const computed = window.getComputedStyle(source);
  target.removeAttribute('class');
  target.removeAttribute('style');
  for (const property of PRESENTATION_PROPERTIES) {
    const value = computed.getPropertyValue(property).trim();
    if (value !== '' && value !== 'depends on user agent') {
      target.setAttribute(property, resolveCssVariables(source, value));
    }
  }
}

function addStandaloneSurface(
  source: SVGSVGElement,
  target: SVGSVGElement,
  dimensions: SvgDimensions,
): void {
  const computed = window.getComputedStyle(source);
  const background = computed.backgroundColor.trim();
  const borderColor = computed.borderTopColor.trim();
  const borderWidth = Number.parseFloat(computed.borderTopWidth);
  const radius = Number.parseFloat(computed.borderTopLeftRadius);
  const alpha = /^rgba\([^,]+,[^,]+,[^,]+,\s*([^)]+)\)$/i.exec(background)?.[1];
  const transparent =
    background === '' ||
    background === 'transparent' ||
    (alpha !== undefined && Number(alpha) === 0);
  if (transparent && (!Number.isFinite(borderWidth) || borderWidth <= 0)) return;

  const inset = Number.isFinite(borderWidth) && borderWidth > 0 ? borderWidth / 2 : 0;
  const surface = document.createElementNS(SVG_NAMESPACE, 'rect');
  surface.setAttribute('x', String(inset));
  surface.setAttribute('y', String(inset));
  surface.setAttribute('width', String(Math.max(dimensions.width - inset * 2, 0)));
  surface.setAttribute('height', String(Math.max(dimensions.height - inset * 2, 0)));
  surface.setAttribute('fill', transparent ? 'none' : resolveCssVariables(source, background));
  if (Number.isFinite(borderWidth) && borderWidth > 0 && borderColor !== '') {
    surface.setAttribute('stroke', resolveCssVariables(source, borderColor));
    surface.setAttribute('stroke-width', String(borderWidth));
  }
  if (Number.isFinite(radius) && radius > 0) {
    surface.setAttribute('rx', String(radius));
    surface.setAttribute('ry', String(radius));
  }
  surface.setAttribute('aria-hidden', 'true');
  target.insertBefore(surface, target.firstChild);
}

export function serializeStandaloneSvg(svg: SVGSVGElement): string {
  if (svg.namespaceURI !== SVG_NAMESPACE) {
    throw new Error('Chart export requires an SVG element.');
  }
  const dimensions = getSvgDimensions(svg);
  const clone = svg.cloneNode(true) as SVGSVGElement;
  const sourceElements = [svg, ...Array.from(svg.querySelectorAll<SVGElement>('*'))];
  const targetElements = [clone, ...Array.from(clone.querySelectorAll<SVGElement>('*'))];
  if (sourceElements.length !== targetElements.length) {
    throw new Error('Chart SVG could not be cloned for export.');
  }

  for (let index = 0; index < sourceElements.length; index += 1) {
    const source = sourceElements[index];
    const target = targetElements[index];
    if (source === undefined || target === undefined) {
      throw new Error('Chart SVG contains an invalid element.');
    }
    if (source.namespaceURI === SVG_NAMESPACE && target.namespaceURI === SVG_NAMESPACE) {
      applyStandaloneStyles(source, target);
    } else {
      target.removeAttribute('class');
      target.removeAttribute('style');
    }
  }

  clone.querySelectorAll('style').forEach((style) => style.remove());
  if (clone.querySelector('script, foreignObject, image')) {
    throw new Error('Chart SVG contains unsupported embedded content.');
  }
  for (const element of Array.from(clone.querySelectorAll('*'))) {
    for (const attribute of Array.from(element.attributes)) {
      if (
        (attribute.name === 'href' || attribute.name === 'xlink:href') &&
        attribute.value !== '' &&
        !attribute.value.startsWith('#')
      ) {
        throw new Error('Chart SVG contains an external resource reference.');
      }
    }
  }

  clone.setAttribute('width', String(dimensions.width));
  clone.setAttribute('height', String(dimensions.height));
  clone.setAttribute('viewBox', dimensions.viewBox);
  addStandaloneSurface(svg, clone, dimensions);
  return new XMLSerializer().serializeToString(clone);
}

function svgDataUrl(serializedSvg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(serializedSvg)}`;
}

export async function svgToPngBlob(svg: SVGSVGElement): Promise<Blob> {
  const serializedSvg = serializeStandaloneSvg(svg);
  const { width, height } = getSvgDimensions(svg);
  if (typeof Image !== 'function') {
    throw new Error('This browser does not support SVG image loading.');
  }

  const image = new Image();
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(width * PNG_SCALE);
  canvas.height = Math.ceil(height * PNG_SCALE);

  try {
    if (typeof canvas.getContext !== 'function' || typeof canvas.toBlob !== 'function') {
      throw new Error('This browser does not support PNG canvas export.');
    }
    const context = canvas.getContext('2d');
    if (context === null) throw new Error('The browser could not create a 2D canvas context.');

    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error('The browser could not load the chart SVG image.'));
      image.src = svgDataUrl(serializedSvg);
    });
    if (image.naturalWidth === 0 || image.naturalHeight === 0) {
      throw new Error('The chart SVG image has no drawable dimensions.');
    }

    context.scale(PNG_SCALE, PNG_SCALE);
    context.drawImage(image, 0, 0, width, height);
    const blob = await new Promise<Blob>((resolve, reject) => {
      try {
        canvas.toBlob((result) => {
          if (result === null) {
            reject(new Error('The browser could not encode the chart as PNG.'));
          } else {
            resolve(result);
          }
        }, 'image/png');
      } catch (error) {
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
    if (blob.type !== 'image/png' || blob.size === 0) {
      throw new Error('The browser returned an empty or invalid PNG image.');
    }
    return blob;
  } finally {
    image.onload = null;
    image.onerror = null;
    image.src = '';
    canvas.width = 0;
    canvas.height = 0;
  }
}

export function chartExportFilename(
  repositoryFullName: string,
  reportTitle: string,
  format: 'png' | 'svg',
): string {
  const base = safeCsvFilename(repositoryFullName, reportTitle, 'development-activity').replace(
    /\.csv$/,
    '',
  );
  const suffix = `-weekly-commit-activity.${format}`;
  const prefix = base.slice(0, 120 - suffix.length).replace(/[.-]+$/g, '') || 'report';
  return `${prefix}${suffix}`;
}
