declare module 'virtual:music-manifest' {
  const tracks: Array<{
    id: string;
    name: string;
    src: string;
  }>;
  export default tracks;
}
