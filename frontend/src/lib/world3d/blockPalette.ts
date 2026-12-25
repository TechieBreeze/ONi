export interface BlockVisual {
  color: [number, number, number] // RGB in 0..1
  transparent: boolean
  emissive?: boolean
}

function hexToRgb(hex: number): [number, number, number] {
  return [
    ((hex >> 16) & 255) / 255,
    ((hex >> 8) & 255) / 255,
    (hex & 255) / 255,
  ]
}

const RULES: Array<{ match: RegExp; hex: number; transparent?: boolean; emissive?: boolean }> = [
  // Transparent glass / water / portals
  { match: /glass|pane|window|lsc_glass/i, hex: 0x67d8ff, transparent: true },
  { match: /water|fluid|oil|benzene/i, hex: 0x2f8be6, transparent: true },
  { match: /lava/i, hex: 0xff6b2b, transparent: false, emissive: true },
  { match: /glowstone|lamp|lantern|light/i, hex: 0xffe49c, emissive: true },

  // GregTech & KekzTech industrial casings & coils
  { match: /lsc_casing|supercapacitor/i, hex: 0x265b9c },
  { match: /blockcasings5|coil/i, hex: 0xd9732b, emissive: true },
  { match: /blockcasings8|ptfe|chem/i, hex: 0xdbe6f0 },
  { match: /blockcasings4|stainless/i, hex: 0x9aa6b5 },
  { match: /blockcasings2/i, hex: 0x5c6978 },
  { match: /blockcasings/i, hex: 0x7a8594 },
  { match: /blockmachines/i, hex: 0x3b82f6, emissive: true },
  { match: /gt\.ore|ore/i, hex: 0x8b7e6b },

  // Applied Energistics 2
  { match: /BlockController/i, hex: 0x7c3aed, emissive: true },
  { match: /BlockDrive/i, hex: 0x475569 },
  { match: /BlockCrafting/i, hex: 0x8b5cf6 },
  { match: /appliedenergistics2|ae2fc/i, hex: 0x64748b },

  // Chisel & building materials
  { match: /laboratoryblock/i, hex: 0xd6dee8 },
  { match: /factoryblock/i, hex: 0x374151 },
  { match: /concrete|asphalt/i, hex: 0x4b5563 },

  // Vanilla terrain
  { match: /minecraft:grass/i, hex: 0x4e8c44 },
  { match: /minecraft:dirt|farmland/i, hex: 0x7a5738 },
  { match: /minecraft:stone|cobblestone|gravel/i, hex: 0x7c828a },
  { match: /minecraft:sand/i, hex: 0xd9c88c },
  { match: /minecraft:log|wood|plank/i, hex: 0x9c7248 },
  { match: /minecraft:leaves/i, hex: 0x397338, transparent: true },
  { match: /minecraft:bedrock/i, hex: 0x262930 },
  { match: /minecraft:snow|ice/i, hex: 0xdceeff },
]

const cache = new Map<string, BlockVisual>()

function hashColor(id: string): [number, number, number] {
  let h = 2166136261
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  // Muted industrial palette (avoid harsh neon)
  const r = 0.35 + (((h >>> 0) % 100) / 100) * 0.4
  const g = 0.35 + (((h >>> 8) % 100) / 100) * 0.4
  const b = 0.35 + (((h >>> 16) % 100) / 100) * 0.4
  return [r, g, b]
}

export function getBlockVisual(blockId: string): BlockVisual {
  const existing = cache.get(blockId)
  if (existing) return existing

  for (const rule of RULES) {
    if (rule.match.test(blockId)) {
      const vis: BlockVisual = {
        color: hexToRgb(rule.hex),
        transparent: Boolean(rule.transparent),
        emissive: Boolean(rule.emissive),
      }
      cache.set(blockId, vis)
      return vis
    }
  }

  const fallback: BlockVisual = {
    color: hashColor(blockId),
    transparent: false,
  }
  cache.set(blockId, fallback)
  return fallback
}
