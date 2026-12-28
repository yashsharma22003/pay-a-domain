/**
 * The fine wavy lines of banknotes and cheques. Each of the six signatures
 * behind an address is one strand, and the address decides its shape, so two
 * addresses never look the same.
 */
export const STRANDS = 6;
/** Fine lines per strand. */
const LINES = 7;
const TURN = 2 * Math.PI;

interface Strand {
  /** Waves around the ring. */
  waves: number;
  /** Slower swell of those waves. */
  swells: number;
  phase: number;
  depth: number;
}

function strandOf(address: string, index: number): Strand {
  const random = randomFrom(`${address}/${index}`);
  const swells = 3 + Math.floor(random() * 5);
  return {
    // The same number of waves in every swell, so that the ring is symmetrical.
    waves: swells * Math.ceil((5 + 3 * index) / swells),
    swells,
    phase: random() * TURN,
    depth: 0.7 + random() * 0.6,
  };
}

/** How far a line is from the middle of its strand, from -1 to 1. */
const offset = ({ waves, swells, phase }: Strand, line: number, angle: number) =>
  Math.sin(waves * angle + phase + (line / LINES) * Math.PI) *
  (0.62 + 0.38 * Math.cos(swells * angle + phase));

/** One strand as rings around the origin, inside a radius of 100. */
export function ring(address: string, index: number): string[] {
  const strand = strandOf(address, index);
  const radius = 21 + index * 13.2;
  const height = 10.5 * strand.depth;
  return lines(strand.waves * 16, (line, part) => {
    const angle = part * TURN;
    const distance = radius + height * offset(strand, line, angle);
    return [distance * Math.cos(angle), distance * Math.sin(angle)];
  });
}

/** The same strand drawn as a signature, 200 wide and 40 high. */
export function signature(address: string, index: number): string[] {
  const strand = strandOf(address, index);
  return lines(120, (line, part) => {
    // It starts and ends in a point, as if a pen had drawn it.
    const swell = Math.sin(part * Math.PI) ** 0.6;
    return [part * 200, 20 + 17 * swell * offset(strand, line, (part * TURN) / 2.5)];
  });
}

function lines(points: number, at: (line: number, part: number) => [number, number]): string[] {
  return Array.from({ length: LINES }, (_, line) => {
    const path = Array.from({ length: points + 1 }, (_, i) =>
      at(line, i / points).map((value) => value.toFixed(1)).join(" "),
    );
    return `M${path.join("L")}`;
  });
}

/** Numbers from 0 to 1 that are always the same for the same text (mulberry32). */
function randomFrom(text: string): () => number {
  let state = 0;
  for (const letter of text) state = Math.imul(state ^ letter.charCodeAt(0), 0x5bd1e995) ^ (state >>> 13);
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
  };
}
