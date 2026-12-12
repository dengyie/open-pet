import { randomBytes } from "node:crypto"
import { existsSync } from "node:fs"
import { chmod, mkdir, readFile, stat, unlink, writeFile } from "node:fs/promises"
import { resolve } from "node:path"
import { renameWithWindowsRetry } from "./http-utils.js"

export function validateProviderKeys(value) {
	if (!value || typeof value !== "object" || Array.isArray(value)) return "provider key file must contain an object"
	if (Object.keys(value).length > 100) return "too many provider keys"
	for (const [id, secret] of Object.entries(value)) {
		if (!id || id.length > 160 || typeof secret !== "string" || !secret.trim() || secret.length > 8192) return "invalid provider key entry"
	}
	return null
}

export function createResidentProviderKeyStore({ providerKeysFile } = {}) {
	let providerWriteQueue = Promise.resolve()

	async function readResidentProviderKeys() {
		if (!providerKeysFile) return {}
		if (!existsSync(providerKeysFile)) return {}
		const metadata = await stat(providerKeysFile)
		// Windows stat/chmod do not expose POSIX mode bits (mode always reports 0666),
		// so the 0600 check is POSIX-only; ACL enforcement on Windows stays with the directory.
		if (process.platform !== "win32" && (metadata.mode & 0o077) !== 0) throw new Error("provider key file permissions must be 0600")
		if (typeof process.getuid === "function" && metadata.uid !== process.getuid()) throw new Error("provider key file owner is invalid")
		let parsed
		try { parsed = JSON.parse(await readFile(providerKeysFile, "utf8")) } catch { throw new Error("provider key file is invalid JSON") }
		const error = validateProviderKeys(parsed)
		if (error) throw new Error(error)
		return structuredClone(parsed)
	}

	async function persistResidentProviderKeyNow(providerId, value) {
		if (!providerKeysFile) throw new Error("resident provider key file is not configured")
		const current = await readResidentProviderKeys()
		if (value === null) delete current[providerId]
		else current[providerId] = value
		const error = validateProviderKeys(current)
		if (error) throw new Error(error)
		const directory = resolve(providerKeysFile, "..")
		await mkdir(directory, { recursive: true, mode: 0o700 })
		const temporary = `${providerKeysFile}.tmp-${process.pid}-${randomBytes(6).toString("hex")}`
		try {
			await writeFile(temporary, JSON.stringify(current) + "\n", { mode: 0o600, flag: "wx" })
			await chmod(temporary, 0o600)
			await renameWithWindowsRetry(temporary, providerKeysFile)
		} finally {
			if (existsSync(temporary)) {
				try { await unlink(temporary) } catch {}
			}
		}
	}

	function persistResidentProviderKey(providerId, value) {
		const operation = providerWriteQueue.then(
			() => persistResidentProviderKeyNow(providerId, value),
			() => persistResidentProviderKeyNow(providerId, value),
		)
		providerWriteQueue = operation.catch(() => undefined)
		return operation
	}

	return {
		readResidentProviderKeys,
		persistResidentProviderKey,
	}
}
