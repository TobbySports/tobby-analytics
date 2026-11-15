// Reemplazo de `bson-objectid` (Metrica: `ObjectId().toHexString()`), sin
// sumar la dependencia: 24 caracteres hex = 4 bytes de segundos + 5 bytes
// aleatorios por proceso + 3 bytes de contador, como un ObjectId de MongoDB.
const processRandom = (() => {
  const bytes = new Uint8Array(5);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
})();

let counter = Math.floor(Math.random() * 0xffffff);

export function generateObjectId(): string {
  const seconds = Math.floor(Date.now() / 1000).toString(16).padStart(8, '0');
  counter = (counter + 1) % 0x1000000;
  return seconds + processRandom + counter.toString(16).padStart(6, '0');
}
