type RelicStatusMaximum = Readonly<{ code: number; displayValue: number }>

// Reviewed MH4G status calculation and equipment limit check; these are extended
// indices, not naturally obtainable tiers or a guarantee of task/save acceptance.
// code.bin SHA-256: d94ec346cc265fa971101a29193ab377103ed0b677b1d309a5f847019d765604
// Native status calculation: 0x2EB1E0; positive internal values >= 101 flag overflow.
export function getMh4gRelicStatusMaximum(saveType: number): RelicStatusMaximum | null {
  if ([7, 18].includes(saveType)) return { code: 0x32, displayValue: 970 }
  if ([8, 16, 17, 19].includes(saveType)) return { code: 0x60, displayValue: 1000 }
  if ([9, 10, 13, 14, 15, 20].includes(saveType)) return { code: 0x43, displayValue: 800 }
  return null
}

export function isMh4gRelicLegacyStatusOverflow(saveType: number, code: number): boolean {
  return getMh4gRelicStatusMaximum(saveType)?.code === 0x60 && code === 0x5f
}

// 0x2EB0AC uses a different index for elements. Only these extended
// indices were checked for each of the five elements on this revision.
export function relicMaximum(domain: string, saveType: number): RelicStatusMaximum | null {
  const status = getMh4gRelicStatusMaximum(saveType)
  if (domain === 'status_value') return status
  if (!status || domain !== 'attribute_value') return null
  return { code: status.code + 0x26, displayValue: status.displayValue }
}

export function relicOverflowLabel(domain: string, saveType: number, code: number) {
  if (domain === 'status_value' && isMh4gRelicLegacyStatusOverflow(saveType, code)) return '1170'
  if (domain === 'attribute_value') {
    if (code === 0x1c) return '旧版元素档'
    if (code === 0x85 && relicMaximum(domain, saveType)?.code === 0x86) return '1170'
  }
  return null
}

// Raw attack at 0x2E77A4 before the weapon's panel multiplier.
export function relicAttack(saveType: number, code: number, base: number, level: number, special: number) {
  const boost = saveType === 7 || saveType === 9 ? special : 0
  if (level > 3 || boost > 2) return null
  let attack = base
  if (code === 91) attack = level === 0 ? 355 : 100
  else if (code === 28) attack = [55, 255, 80, 10][level]
  else if (code > 20) return null
  else if (code < 18 && code !== 13) {
    attack += level * 10
    if (code < 2 && level >= 2) attack += 20
    if ((code === 2 || code === 3) && level >= 2) attack += 10
    if (code === 4 && level >= 1) attack += 10
    if (code === 10 && level === 3) attack += 10
    if (code === 16 && level >= 1) attack -= 10
  }
  return attack + boost * 10
}
