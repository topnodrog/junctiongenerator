"use client";

import { useState } from "react";

const name = "jgordon5240";
const domain = "gmail.com";

export default function Contact() {
  const [open, setOpen] = useState(false);
  const address = name + "@" + domain;

  // A server-rendered mailto gets rewritten at the edge. Keep the native
  // disclosure usable without the injected email decoder or JavaScript.
  return (
    <details onToggle={event => setOpen(event.currentTarget.open)}>
      <summary>Contact James by email</summary>
      {open ? <a href={"mailto:" + address + "?subject=Junction%20Generator%20project"}>{address}</a>
        : <span>{name} [at] {domain}</span>}
    </details>
  );
}
