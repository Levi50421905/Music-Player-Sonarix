/** Preset equalizer, 10 band dalam dB. Dipakai halaman Equalizer dan remote HP. */
export const EQ_PRESETS: Record<string, number[]> = {
  "Flat":         [ 0,  0,  0,  0,  0,  0,  0,  0,  0,  0],
  "Bass Boost":   [ 7,  6,  4,  2,  0,  0,  0,  0,  0,  0],
  "Treble Boost": [ 0,  0,  0,  0,  0,  1,  2,  4,  6,  7],
  "Vocal":        [-2, -2,  0,  2,  4,  4,  3,  2,  1,  0],
  "Rock":         [ 5,  4,  2,  0, -1, -1,  0,  2,  4,  5],
  "Electronic":   [ 5,  4,  1,  0, -2, -1,  1,  3,  4,  5],
  "Jazz":         [ 3,  2,  1,  2,  0, -1, -1,  0,  2,  3],
  "Classical":    [ 4,  3,  2,  1,  0,  0, -1, -1,  2,  3],
  "Pop":          [-1,  0,  2,  3,  3,  2,  0, -1, -1, -1],
  "Hip-Hop":      [ 5,  4,  2,  3,  0, -1,  0,  1,  2,  3],
};
