const shortHosts = new Set(['bit.ly', 't.co', 'tinyurl.com', 'rebrand.ly', 'is.gd', 'goo.gl', 'shorturl.at'])

export function hasSubject(subject) {
  if (typeof subject !== 'string' || /[\p{Cc}\u2028\u2029]/u.test(subject)) return false
  const visible = subject.replace(/[\s\p{Default_Ignorable_Code_Point}]/gu, '')
  return !/^(?:(?:re|fw|fwd|回覆|回复|轉寄|转发)[:：])*$/i.test(visible)
}

function webUrl(value) {
  if (!/^https?:\/\//i.test(value)) return null
  try {
    return new URL(value)
  } catch {
    return null
  }
}

export function inspectMessage({subject, text, manyType, receiveEmail}, root) {
  const warnings = new Set()
  const hosts = new Set()
  subject = typeof subject === 'string' ? subject.trim() : ''
  if (/^\[?est-[a-f\d]{8,64}\]?$/i.test(subject)) warnings.add('tagOnly')
  if ([...subject].length > 60 || /[!！]{2}/.test(subject) ||
      (!/[a-z]/.test(subject) && subject.replace(/[^A-Z]/g, '').length >= 8)) {
    warnings.add('subjectStyle')
  }
  if (manyType === 'divide' && receiveEmail.length > 1) warnings.add('mailingList')

  const images = root.querySelectorAll('img')
  if (images.length && text.trim().length < 20) warnings.add('imageText')
  for (const image of images) {
    if (!image.getAttribute('alt')?.trim()) warnings.add('imageAlt')
    const source = image.getAttribute('src') || ''
    if (/^data:image\/[^,]+;base64,/i.test(source) && source.length * 0.75 > 512 * 1024) {
      warnings.add('imageSize')
    }
  }

  for (const anchor of root.querySelectorAll('a[href]')) {
    const href = anchor.getAttribute('href').trim()
    if (/^(?:mailto:|tel:|#)/i.test(href)) continue
    const target = webUrl(href)
    if (!target || target.protocol !== 'https:' || target.username || target.password) warnings.add('linkCheck')
    if (!target) continue
    hosts.add(target.hostname)
    if (shortHosts.has(target.hostname)) warnings.add('shortLink')
    const label = anchor.textContent.trim()
    const shown = webUrl(/^[\w.-]+\.[a-z]{2,}(?:[/?#]|$)/i.test(label) ? `https://${label}` : label)
    if (shown && shown.hostname !== target.hostname) warnings.add('linkMismatch')
  }
  return {
    warnings: [...warnings],
    hosts: [...hosts],
    imageCount: images.length,
    preview: [...text.trim().slice(0, 300).replace(/\s+/g, ' ')].slice(0, 90).join('')
  }
}
