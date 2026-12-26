import { parseHTML } from 'linkedom';

const ALLOWED_TAGS = new Set([
	'a', 'abbr', 'address', 'article', 'b', 'blockquote', 'br', 'caption', 'center',
	'code', 'col', 'colgroup', 'dd', 'del', 'div', 'dl', 'dt', 'em', 'font',
	'footer', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hr', 'i', 'img',
	'li', 'main', 'ol', 'p', 'pre', 'q', 's', 'section', 'small', 'span', 'strong',
	'style', 'sub', 'sup', 'table', 'tbody', 'td', 'tfoot', 'th', 'thead', 'tr',
	'u', 'ul'
]);

const GLOBAL_ATTRIBUTES = new Set(['class', 'dir', 'id', 'lang', 'role', 'style', 'title']);
const TAG_ATTRIBUTES = {
	a: new Set(['href', 'name']),
	col: new Set(['align', 'span', 'valign', 'width']),
	div: new Set(['align']),
	font: new Set(['color', 'face', 'size']),
	hr: new Set(['align', 'color', 'size', 'width']),
	img: new Set(['align', 'alt', 'border', 'height', 'hspace', 'src', 'vspace', 'width']),
	p: new Set(['align']),
	table: new Set(['align', 'bgcolor', 'border', 'cellpadding', 'cellspacing', 'height', 'width']),
	tbody: new Set(['align', 'bgcolor', 'valign']),
	td: new Set(['align', 'bgcolor', 'colspan', 'height', 'nowrap', 'rowspan', 'valign', 'width']),
	tfoot: new Set(['align', 'bgcolor', 'valign']),
	th: new Set(['align', 'bgcolor', 'colspan', 'height', 'nowrap', 'rowspan', 'scope', 'valign', 'width']),
	thead: new Set(['align', 'bgcolor', 'valign']),
	tr: new Set(['align', 'bgcolor', 'height', 'valign'])
};

// HTML email layout depends heavily on inline CSS. Keep presentation properties,
// while excluding browser-integration and executable CSS features.
const ALLOWED_STYLE_PROPERTIES = new Set([
	'align-content', 'align-items', 'align-self', 'background', 'background-color',
	'background-clip', 'background-image', 'background-origin', 'background-position',
	'background-repeat', 'background-size',
	'border', 'border-bottom', 'border-bottom-color', 'border-bottom-left-radius',
	'border-bottom-right-radius', 'border-bottom-style', 'border-bottom-width',
	'border-collapse', 'border-color', 'border-left', 'border-left-color',
	'border-left-style', 'border-left-width', 'border-radius', 'border-right',
	'border-right-color', 'border-right-style', 'border-right-width', 'border-spacing',
	'border-style', 'border-top', 'border-top-color', 'border-top-left-radius',
	'border-top-right-radius', 'border-top-style', 'border-top-width', 'border-width',
	'bottom', 'box-shadow', 'box-sizing', 'clear', 'clip', 'clip-path', 'color',
	'direction', 'display', 'flex', 'flex-basis', 'flex-direction', 'flex-flow',
	'flex-grow', 'flex-shrink', 'flex-wrap', 'float', 'font',
	'font-family', 'font-size', 'font-stretch', 'font-style', 'font-variant',
	'font-weight', 'gap', 'height', 'justify-content', 'left', 'letter-spacing', 'line-height',
	'list-style', 'list-style-position', 'list-style-type', 'margin', 'margin-bottom',
	'margin-left', 'margin-right', 'margin-top', 'max-height', 'max-width', 'min-height',
	'min-width', 'object-fit', 'opacity', 'outline', 'outline-color', 'outline-style',
	'outline-width', 'overflow', 'overflow-wrap', 'overflow-x', 'overflow-y', 'padding',
	'padding-bottom', 'padding-left', 'padding-right', 'padding-top', 'position', 'right',
	'table-layout', 'text-align', 'text-decoration', 'text-indent', 'text-overflow', 'text-shadow',
	'text-transform', 'top', 'vertical-align', 'visibility', 'white-space', 'width',
	'word-break', 'word-spacing', 'word-wrap', 'z-index', '-ms-text-size-adjust',
	'-webkit-text-size-adjust'
]);

const DANGEROUS_CSS_VALUE = /(?:expression\s*\(|javascript\s*:|vbscript\s*:|@import|behavior\s*:|-moz-binding|[<>\\])/i;

const SAFE_DATA_IMAGE = /^data:image\/(?:png|gif|jpe?g|webp);base64,/i;
const SAFE_MAIL_IMAGE = /^\{\{domain\}\}attachments\/[A-Za-z0-9._/-]+$/;

function normalizeUrl(value) {
	return String(value || '').replace(/[\u0000-\u001F\u007F\s]+/g, '').trim();
}

function isSafeUrl(value, tag, attribute) {
	const normalized = normalizeUrl(value);
	if (!normalized) return false;
	if (normalized.startsWith('#')) return attribute === 'href';
	if (attribute === 'src' && (SAFE_DATA_IMAGE.test(normalized) || SAFE_MAIL_IMAGE.test(normalized))) {
		return true;
	}
	try {
		const url = new URL(normalized, 'https://mail.invalid');
		if (url.origin === 'https://mail.invalid') return normalized.startsWith('/');
		if (attribute === 'href') return ['http:', 'https:', 'mailto:', 'tel:'].includes(url.protocol);
		return tag === 'img' && ['http:', 'https:'].includes(url.protocol);
	} catch {
		return false;
	}
}

function hasOnlySafeCssUrls(value) {
	let unsafeUrl = false;
	const withoutUrls = value.replace(/url\(\s*(['"]?)(.*?)\1\s*\)/gi, (_match, _quote, rawUrl) => {
		const normalized = normalizeUrl(rawUrl);
		const safe = SAFE_DATA_IMAGE.test(normalized) || SAFE_MAIL_IMAGE.test(normalized) || /^https?:\/\//i.test(normalized);
		if (!safe) unsafeUrl = true;
		return '';
	});
	return !unsafeUrl && !/url\s*\(/i.test(withoutUrls);
}

function splitCssDeclarations(css) {
	const declarations = [];
	let current = '';
	let quote = '';
	let parentheses = 0;

	for (const character of css) {
		if (quote) {
			current += character;
			if (character === quote) quote = '';
			continue;
		}
		if (character === '"' || character === "'") {
			quote = character;
			current += character;
			continue;
		}
		if (character === '(') parentheses += 1;
		if (character === ')' && parentheses > 0) parentheses -= 1;
		if (character === ';' && parentheses === 0) {
			declarations.push(current);
			current = '';
			continue;
		}
		current += character;
	}

	if (current) declarations.push(current);
	return declarations;
}

function sanitizeCssDeclarations(css) {
	const cleanCss = String(css || '').replace(/\/\*[\s\S]*?\*\//g, '').slice(0, 16 * 1024);
	const safeDeclarations = [];

	for (const declaration of splitCssDeclarations(cleanCss)) {
		const separator = declaration.indexOf(':');
		if (separator < 1) continue;

		const property = declaration.slice(0, separator).trim().toLowerCase();
		const value = declaration.slice(separator + 1).trim();
		const allowedProperty = ALLOWED_STYLE_PROPERTIES.has(property) || property.startsWith('mso-');
		if (!allowedProperty || !value || value.length > 2048 || DANGEROUS_CSS_VALUE.test(value) || !hasOnlySafeCssUrls(value)) continue;
		if (property === 'position' && /^(?:fixed|sticky)\b/i.test(value)) continue;

		safeDeclarations.push(`${property}: ${value}`);
	}

	return safeDeclarations.join('; ');
}

function findClosingBrace(css, openingBrace) {
	let depth = 0;
	let quote = '';
	for (let index = openingBrace; index < css.length; index += 1) {
		const character = css[index];
		if (quote) {
			if (character === quote) quote = '';
			continue;
		}
		if (character === '"' || character === "'") {
			quote = character;
			continue;
		}
		if (character === '{') depth += 1;
		if (character === '}') {
			depth -= 1;
			if (depth === 0) return index;
		}
	}
	return -1;
}

function sanitizeStyleSheet(css, depth = 0) {
	if (depth > 2) return '';
	const source = String(css || '').replace(/\/\*[\s\S]*?\*\//g, '').slice(0, 256 * 1024);
	if (DANGEROUS_CSS_VALUE.test(source) || !hasOnlySafeCssUrls(source)) return '';

	const safeRules = [];
	let position = 0;
	while (position < source.length) {
		const openingBrace = source.indexOf('{', position);
		if (openingBrace < 0) break;
		const closingBrace = findClosingBrace(source, openingBrace);
		if (closingBrace < 0) break;

		const prelude = source.slice(position, openingBrace).trim();
		const body = source.slice(openingBrace + 1, closingBrace);
		if (/^@(media|supports)\b/i.test(prelude) && !/[;{}\\<>]/.test(prelude)) {
			const nestedRules = sanitizeStyleSheet(body, depth + 1);
			if (nestedRules) safeRules.push(`${prelude}{${nestedRules}}`);
		} else if (prelude && !prelude.startsWith('@') && !/[{}\\<>]/.test(prelude)) {
			const declarations = sanitizeCssDeclarations(body);
			if (declarations) safeRules.push(`${prelude}{${declarations}}`);
		}

		position = closingBrace + 1;
	}

	return safeRules.join('');
}

function sanitizeElement(element) {
	const tag = element.localName?.toLowerCase();
	if (!ALLOWED_TAGS.has(tag)) {
		if (['script', 'style', 'iframe', 'object', 'embed', 'form', 'input', 'button', 'textarea', 'select', 'option', 'meta', 'base', 'link', 'svg', 'math'].includes(tag)) {
			element.remove();
			return;
		}
		element.replaceWith(...element.childNodes);
		return;
	}

	for (const attribute of [...element.attributes]) {
		const name = attribute.name.toLowerCase();
		const allowed = GLOBAL_ATTRIBUTES.has(name) || TAG_ATTRIBUTES[tag]?.has(name);
		if (!allowed || name.startsWith('on') || name.includes(':')) {
			element.removeAttribute(attribute.name);
			continue;
		}
		if ((name === 'href' || name === 'src') && !isSafeUrl(attribute.value, tag, name)) {
			element.removeAttribute(attribute.name);
		}
		if (name === 'style') {
			const safeStyle = sanitizeCssDeclarations(attribute.value);
			if (safeStyle) element.setAttribute('style', safeStyle);
			else element.removeAttribute(attribute.name);
		}
	}

	if (tag === 'style') {
		const safeStyleSheet = sanitizeStyleSheet(element.textContent);
		if (safeStyleSheet) element.textContent = safeStyleSheet;
		else element.remove();
		return;
	}

	if (tag === 'a' && element.hasAttribute('href')) {
		element.setAttribute('target', '_blank');
		element.setAttribute('rel', 'noopener noreferrer nofollow');
	}
	if (tag === 'img' && element.hasAttribute('src')) {
		element.setAttribute('loading', 'lazy');
		element.setAttribute('referrerpolicy', 'no-referrer');
	}
}

export function sanitizeEmailHtml(html) {
	if (!html) return '';
	const source = String(html).slice(0, 2 * 1024 * 1024);
	const { document } = parseHTML(`<!doctype html><html><body>${source}</body></html>`);
	const root = document.body;
	if (!root) return '';

	for (const element of [...root.querySelectorAll('*')]) sanitizeElement(element);
	return root.innerHTML;
}

export function escapeHtml(value) {
	return String(value ?? '')
		.replaceAll('&', '&amp;')
		.replaceAll('<', '&lt;')
		.replaceAll('>', '&gt;')
		.replaceAll('"', '&quot;')
		.replaceAll("'", '&#39;');
}
