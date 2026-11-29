import DOMPurify, {
  type Config,
  type ElementHook,
  type UponSanitizeElementHook,
} from 'dompurify';

const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';

const STRIPPED_STYLE_PROPS = [
  'color',
  'background',
  'background-color',
  'background-image',
  'width',
  'min-width',
  'height',
] as const;

const LEGACY_COLOR_ATTRS = [
  'bgcolor',
  'color',
  'background',
  'text',
  'link',
  'vlink',
  'alink',
] as const;

const MEDIA_DIMENSION_TAGS = new Set(['img', 'video', 'picture', 'source']);

const SANITIZE_CONFIG: Config = {
  USE_PROFILES: { html: true, svg: true },
  FORBID_TAGS: [
    'script',
    'style',
    'iframe',
    'frame',
    'frameset',
    'object',
    'embed',
    'applet',
    'base',
    'link',
    'meta',
    'form',
    'input',
    'button',
    'textarea',
    'select',
  ],
  FORBID_ATTR: ['bgcolor', 'text', 'link', 'vlink', 'alink'],
  ADD_ATTR: ['target', 'rel', 'loading'],
  ALLOW_DATA_ATTR: false,
  ALLOW_UNKNOWN_PROTOCOLS: false,
};

function isSvgElement(element: Element): boolean {
  return (
    element.namespaceURI === SVG_NAMESPACE ||
    element.tagName.toLowerCase() === 'svg' ||
    Boolean(element.closest('svg'))
  );
}

function parsePixelDimension(value: string | null): number | null {
  if (!value) return null;
  const normalized = value.trim().toLowerCase().replace(/px$/, '');
  if (!/^\d+(\.\d+)?$/.test(normalized)) return null;
  return Number(normalized);
}

function isTrackingPixel(img: Element): boolean {
  const width = parsePixelDimension(img.getAttribute('width'));
  const height = parsePixelDimension(img.getAttribute('height'));

  if (
    (width !== null && width <= 1 && (height === null || height <= 1)) ||
    (height !== null && height <= 1 && (width === null || width <= 1))
  ) {
    return true;
  }

  const inlineStyle = img.getAttribute('style') ?? '';
  if (
    /(?:^|;)\s*(?:width|height)\s*:\s*[01](?:px)?\s*(?:;|$)/i.test(inlineStyle) ||
    /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden)\s*(?:;|$)/i.test(inlineStyle)
  ) {
    return true;
  }

  return false;
}

const handleUponSanitizeElement: UponSanitizeElementHook = (currentNode, hookEvent) => {
  if (!(currentNode instanceof Element)) return;
  if (hookEvent.tagName === 'img' && isTrackingPixel(currentNode)) {
    currentNode.parentNode?.removeChild(currentNode);
  }
};

const handleAfterSanitizeAttributes: ElementHook = (currentNode) => {
  const tagName = currentNode.tagName.toLowerCase();

  if (!isSvgElement(currentNode)) {
    for (const attr of LEGACY_COLOR_ATTRS) {
      currentNode.removeAttribute(attr);
    }

    if (!MEDIA_DIMENSION_TAGS.has(tagName)) {
      currentNode.removeAttribute('width');
      currentNode.removeAttribute('height');
    }

    if (currentNode instanceof HTMLElement && currentNode.hasAttribute('style')) {
      for (const prop of STRIPPED_STYLE_PROPS) {
        currentNode.style.removeProperty(prop);
      }
      if (!currentNode.style.cssText.trim()) {
        currentNode.removeAttribute('style');
      }
    }
  }

  if (tagName === 'a') {
    const href = currentNode.getAttribute('href')?.trim() ?? '';
    if (/^(https?:)?\/\//i.test(href)) {
      currentNode.setAttribute('target', '_blank');
      currentNode.setAttribute('rel', 'noopener noreferrer');
    }
  }

  if (tagName === 'img') {
    currentNode.setAttribute('loading', 'lazy');
  }
};

DOMPurify.addHook('uponSanitizeElement', handleUponSanitizeElement);
DOMPurify.addHook('afterSanitizeAttributes', handleAfterSanitizeAttributes);

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    DOMPurify.removeHook('uponSanitizeElement', handleUponSanitizeElement);
    DOMPurify.removeHook('afterSanitizeAttributes', handleAfterSanitizeAttributes);
  });
}

/**
 * Sanitizes untrusted RSS/article HTML for safe dark-mode rendering.
 */
export function sanitizeArticleHtml(rawHtml: string): string {
  if (!rawHtml) return '';
  return DOMPurify.sanitize(rawHtml, SANITIZE_CONFIG);
}
