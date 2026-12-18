"use client";

import dynamic from "next/dynamic";
import { useState } from "react";

const HeavyChart = dynamic(() => import("./heavy-chart"), {
  loading: () => <p>Loading chart…</p>,
});

export function ClientCounter() {
  const [count, setCount] = useState(0);

  return (
    <section>
      <button type="button" onClick={() => setCount((value) => value + 1)}>
        Clicked {count} times
      </button>
      <HeavyChart points={[1, 2, 3, count]} />
    </section>
  );
}
