const crypto = require('crypto');
const piexif = require('piexifjs');

function computeSha256(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function dmsToDecimal(dmsArray, ref) {
  if (!Array.isArray(dmsArray) || dmsArray.length < 3) return null;
  const toVal = (pair) => {
    if (!Array.isArray(pair) || pair.length !== 2 || pair[1] === 0) return NaN;
    return pair[0] / pair[1];
  };
  const deg = toVal(dmsArray[0]);
  const min = toVal(dmsArray[1]);
  const sec = toVal(dmsArray[2]);
  if (!Number.isFinite(deg) || !Number.isFinite(min) || !Number.isFinite(sec)) {
    return null;
  }
  let decimal = deg + min / 60 + sec / 3600;
  if (ref === 'S' || ref === 'W') {
    decimal = -decimal;
  }
  if (!Number.isFinite(decimal) || decimal < -180 || decimal > 180) {
    return null;
  }
  return Number(decimal.toFixed(7));
}

function extractExifGpsFromJpeg(buffer) {
  try {
    if (!buffer || buffer.length < 4 || buffer[0] !== 0xff || buffer[1] !== 0xd8) {
      return { hasExifGps: false, exifLat: null, exifLng: null };
    }
    const dataStr = buffer.toString('binary');
    const exifObj = piexif.load(dataStr);
    const gps = exifObj && exifObj.GPS;
    if (!gps) {
      return { hasExifGps: false, exifLat: null, exifLng: null };
    }
    const lat = dmsToDecimal(
      gps[piexif.GPSIFD.GPSLatitude],
      gps[piexif.GPSIFD.GPSLatitudeRef]
    );
    const lng = dmsToDecimal(
      gps[piexif.GPSIFD.GPSLongitude],
      gps[piexif.GPSIFD.GPSLongitudeRef]
    );
    if (
      lat === null ||
      lng === null ||
      lat < -90 ||
      lat > 90 ||
      lng < -180 ||
      lng > 180 ||
      (lat === 0 && lng === 0)
    ) {
      return { hasExifGps: false, exifLat: null, exifLng: null };
    }
    return { hasExifGps: true, exifLat: lat, exifLng: lng };
  } catch (_err) {
    return { hasExifGps: false, exifLat: null, exifLng: null };
  }
}

function stripMetadataForPublicCopy(buffer, mimeType) {
  try {
    if (
      mimeType === 'image/jpeg' &&
      buffer &&
      buffer.length >= 2 &&
      buffer[0] === 0xff &&
      buffer[1] === 0xd8
    ) {
      const strippedBinary = piexif.remove(buffer.toString('binary'));
      return {
        buffer: Buffer.from(strippedBinary, 'binary'),
        exifStripped: true,
      };
    }
    return {
      buffer,
      exifStripped: mimeType !== 'image/jpeg',
    };
  } catch (_err) {
    return {
      buffer,
      exifStripped: false,
    };
  }
}

module.exports = {
  computeSha256,
  extractExifGpsFromJpeg,
  stripMetadataForPublicCopy,
};
