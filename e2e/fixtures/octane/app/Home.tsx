import { useState } from '@nativescript-community/octane';

export function Home() {
  const [count, setCount] = useState(0);
  return (
    <stackLayout className="p-5">
      <label text="Octane NativeScript" />
      <label text={`${count} taps`} />
      <button text="TAP" onTap={() => setCount(count + 1)} />
    </stackLayout>
  );
}
