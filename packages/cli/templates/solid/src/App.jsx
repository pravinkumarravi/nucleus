import { createSignal } from "solid-js";

export default function App() {
  const [count, setCount] = createSignal(0);
  return (
    <main style={{ padding: "24px", "font-family": "sans-serif" }}>
      <h1>__APP_NAME__ (Nucleus + SolidJS)</h1>
      <button onClick={() => setCount((c) => c + 1)}>Count: {count()}</button>
    </main>
  );
}
