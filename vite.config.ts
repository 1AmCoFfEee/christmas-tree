import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { readdirSync } from 'node:fs'
import { basename, extname, resolve } from 'node:path'
import type { Plugin } from 'vite'

const AUDIO_EXTENSIONS = new Set(['.aac', '.flac', '.m4a', '.mp3', '.oga', '.ogg', '.opus', '.wav', '.webm'])

function musicManifestPlugin(): Plugin {
  const virtualModuleId = 'virtual:music-manifest'
  const resolvedVirtualModuleId = `\0${virtualModuleId}`
  let musicDirectory = ''

  const scanMusic = () => {
    try {
      return readdirSync(musicDirectory, { withFileTypes: true })
        .filter(entry => entry.isFile() && AUDIO_EXTENSIONS.has(extname(entry.name).toLowerCase()))
        .map(entry => ({
          id: `builtin:${entry.name}`,
          name: basename(entry.name, extname(entry.name)),
          src: `music/${encodeURIComponent(entry.name)}`
        }))
        .sort((left, right) => left.name.localeCompare(right.name, undefined, { numeric: true }))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
      throw error
    }
  }

  return {
    name: 'music-manifest',
    configResolved(config) {
      musicDirectory = resolve(config.root, 'public/music')
    },
    resolveId(id) {
      return id === virtualModuleId ? resolvedVirtualModuleId : null
    },
    load(id) {
      if (id !== resolvedVirtualModuleId) return null
      return `export default ${JSON.stringify(scanMusic())};`
    },
    configureServer(server) {
      server.watcher.add(musicDirectory)
      const reloadForMusicChange = (path: string) => {
        if (resolve(path).startsWith(musicDirectory)) server.ws.send({ type: 'full-reload' })
      }
      server.watcher.on('add', reloadForMusicChange)
      server.watcher.on('unlink', reloadForMusicChange)
    }
  }
}

// https://vite.dev/config/
export default defineConfig(({ command }) => {
  const repositoryName = process.env.GITHUB_REPOSITORY?.split('/')[1] || 'christmas-tree'

  return {
    base: command === 'serve' ? '/' : `/${repositoryName}/`,
    plugins: [react(), musicManifestPlugin()],
  }
})
