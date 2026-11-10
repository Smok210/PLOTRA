/** Statische Ausgabe nach ./out: reine HTML-, CSS- und JS-Dateien, überall zu hosten. */
const nextConfig = {
  output: 'export',
  trailingSlash: true,
  images: { unoptimized: true },
};
export default nextConfig;
