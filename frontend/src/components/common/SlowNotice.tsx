import { useEffect, useState } from 'react';

export function SlowNotice() {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setSlow(true), 5000);
    return () => window.clearTimeout(timer);
  }, []);
  return slow ? <p role="status">Still connecting. The server may need a minute to wake up.</p> : null;
}
