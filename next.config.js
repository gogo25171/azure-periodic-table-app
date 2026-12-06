/** @type {import('next').NextConfig} */
const nextConfig = {
  // Hide the Next.js "N" badge in development (it never ships in production).
  // Runtime errors still open the error overlay.
  devIndicators: false,
  // output: 'export',
  images: {
    unoptimized: true,
    loader: 'imgix',
    path: 'https://onwardplatforms.github.io',
  },
};

module.exports = nextConfig;
