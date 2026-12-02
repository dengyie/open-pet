const fs = require('node:fs')
const path = require('node:path')
const rawSharp = require('sharp')

// On Windows, libvips' operation cache keeps input file descriptors open after
// pipelines settle, causing EPERM during working-directory cleanup.
if (process.platform === 'win32' && typeof rawSharp.cache === 'function') {
  rawSharp.cache(false)
}

const isWindowsLongPath = (filePath) => (
  process.platform === 'win32' &&
  typeof filePath === 'string' &&
  path.resolve(filePath).length >= 248
)

const wrapSharpInstance = (instance) => {
  if (process.platform !== 'win32' || !instance || typeof instance.toFile !== 'function') {
    return instance
  }
  const originalToFile = instance.toFile.bind(instance)
  instance.toFile = async function patchedToFile (fileOut, callback) {
    if (!isWindowsLongPath(fileOut)) {
      return callback ? originalToFile(fileOut, callback) : originalToFile(fileOut)
    }
    try {
      const resolvedOut = path.resolve(fileOut)
      const { data, info } = await instance.toBuffer({ resolveWithObject: true })
      fs.writeFileSync(resolvedOut, data)
      const outputInfo = { ...info, size: data.length }
      if (typeof callback === 'function') {
        callback(null, outputInfo)
        return instance
      }
      return outputInfo
    } catch (error) {
      if (typeof callback === 'function') {
        callback(error)
        return instance
      }
      throw error
    }
  }
  return instance
}

const sharpCompat = function sharpCompat (input, options) {
  let normalizedInput = input
  if (isWindowsLongPath(input)) {
    const resolvedInput = path.resolve(input)
    if (!fs.existsSync(resolvedInput)) {
      throw new Error(`Input file is missing: ${input}`)
    }
    normalizedInput = fs.readFileSync(resolvedInput)
  }
  return wrapSharpInstance(rawSharp(normalizedInput, options))
}

Object.assign(sharpCompat, rawSharp)

module.exports = sharpCompat
