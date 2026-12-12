// Optional offline build. Use Node 24 with sharp 0.34.5 on NODE_PATH.
// node ops/pack-earth.cjs <directory containing the scientific rasters>
// Sources and attribution in readme.md. Keep the raw sheets out of the web root.
// Each of A1..D2 is one 21600² sheet. North is at the top, west at the left.
// land-A1.jpg  = world.topo.200407.3x21600x21600.A1.jpg  (NASA Blue Marble)
// night-A1.jpg = BlackMarble_2016_A1_gray.jpg            (NASA Black Marble)
// cloud.jpg    = 8k_earth_clouds.jpg                     (Solar System Scope)
const fs = require('node:fs');
const path = require('node:path');
const sharp = require('sharp');
const os = require('node:os');

if (!process.argv[2]) throw new Error('Missing source directory');
const src = path.resolve(process.argv[2]);
const dest = path.resolve(__dirname, '..', 'assets', 'earth');
const sheet = 10800;
const width = 4 * sheet;
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'blue-marble-'));
sharp.cache(false);

// Write consecutive scanlines to scratch storage so that even a 43k map
// can be packed in strips. Read across adjacent sheets for the filter border.
async function mosaic(name, channels) {
  const raw = path.join(scratch, name + '.raw');
  const fd = fs.openSync(raw, 'wx+');
  try {
    for (let row = 0; row < 2; row++) {
      for (let col = 0; col < 4; col++) {
        const key = 'ABCD'[col] + (row + 1);
        const file = path.join(src, name + '-' + key + '.jpg');
        const image = sharp(file, {limitInputPixels: 21600 ** 2});
        const {width, height} = await image.metadata();
        if (width !== 21600 || height !== 21600) throw Error('Wrong size: ' + file);
        if (channels === 1) image.greyscale();
        const pixels = await image.resize(sheet, sheet).raw().toBuffer();
        const stride = sheet * channels;
        for (let i = 0; i < sheet; i++) {
          const line = (i + row * sheet) * 4 + col;
          if (fs.writeSync(fd, pixels, i * stride, stride, line * stride) !== stride) throw Error('Write failed');
        }
        console.log(name, key);
      }
    }
    return fd;
  } catch (error) {
    fs.closeSync(fd);
    throw error;
  }
}

function strip(fd, y, size, border, channels) {
  const top = y * size - border;
  const bottom = top + size + 2 * border;
  const first = Math.max(0, top), last = Math.min(width / 2, bottom);
  const length = (last - first) * width * channels;
  const pixels = Buffer.allocUnsafe(length);
  if (fs.readSync(fd, pixels, 0, length, first * width * channels) !== length) throw Error('Short read');
  return { pixels, width, height:last - first, start:top - first, channels };
}

function tile(source, x, size, border) {
  const {pixels, width, height, start, channels} = source;
  const side = size + border * 2;
  const data = Buffer.allocUnsafe(side * side * channels);
  const left = (width + x * size - border) % width;
  const count = Math.min(side, width - left);
  for (let i = 0; i < side; i++) {
    const line = Math.min(height - 1, Math.max(0, start + i)) * width;
    const offset = i * side * channels;
    pixels.copy(data, offset, (line + left) * channels, (line + left + count) * channels);
    if (count < side) pixels.copy(data, offset + count * channels, line * channels, (line + side - count) * channels);
  }
  return data;
}

function encode(pixels, width, height, channels, file, quality) {
  return sharp(pixels, {raw: {width, height, channels}})
    .webp({ quality, effort:4, smartSubsample:true }).toFile(path.join(dest, file));
}

async function pack() {
  fs.mkdirSync(dest, {recursive:true});
  const sky = await sharp(path.join(src, 'cloud.jpg')).greyscale().raw().toBuffer({resolveWithObject:true});
  if (sky.info.width !== 8192 || sky.info.height !== 4096) throw Error('Wrong cloud map size');
  for (let y = 0; y < 8; y++) {
    const source = {pixels:sky.data, width:8192, height:4096, start:y * 512 - 8, channels:1};
    for (let x = 0; x < 16; x++) {
      await encode(tile(source, x, 512, 8), 528, 528, 1, 'c' + (16*y+x) + '.webp', 86);
    }
  }
  const land = await mosaic('land', 3);
  let night;
  try {
    night = await mosaic('night', 1);
    for (let y = 0; y < 24; y++) {
      const day = strip(land, y, 900, 6, 3), lights = strip(night, y, 900, 6, 1);
      const packOne = async x => {
        const rgb = tile(day, x, 900, 6), mono = tile(lights, x, 900, 6);
        // One request per page. Keep the night signal out of alpha during
        // decoding or premultiplied canvas colours would lose the day side.
        const data = Buffer.allocUnsafe(2 * rgb.length);
        rgb.copy(data);
        for (let i = 0, j = rgb.length; i < mono.length; i++, j += 3) {
          data[j] = data[j+1] = data[j+2] = mono[i];
        }
        await encode(data, 912, 1824, 3, 's' + (48*y+x) + '.webp', 84);
      };
      for (let x = 0; x < 48; x += 3) await Promise.all([packOne(x), packOne(x+1), packOne(x+2)]);
      console.log('row', y);
    }
  } finally {
    fs.closeSync(land);
    if (night !== undefined) fs.closeSync(night);
  }
}
pack().finally(() => {
  for (const file of ['land.raw', 'night.raw']) {
    const tmp = path.join(scratch, file);
    if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
  }
  fs.rmdirSync(scratch);
}).catch(error => { console.error(error); process.exitCode = 1; });
