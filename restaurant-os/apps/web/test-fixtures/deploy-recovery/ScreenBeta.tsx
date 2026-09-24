export default function ScreenBeta() {
  return <p data-screen="beta" data-release={import.meta.env.VITE_APP_COMMIT}>Beta</p>;
}
