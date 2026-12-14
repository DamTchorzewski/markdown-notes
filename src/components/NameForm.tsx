import { useEffect, useRef, useState } from "react";

interface Props {
  label: string;
  initial: string;
  onSubmit: (name: string) => void;
  onCancel: () => void;
}

/** An inline text field for a new or changed name: Enter keeps it, Escape or leaving the field cancels. */
export function NameForm({ label, initial, onSubmit, onCancel }: Props) {
  const [value, setValue] = useState(initial);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    input.current?.select();
  }, []);
  return (
    <form
      className="name-form"
      onSubmit={(event) => {
        event.preventDefault();
        const name = value.trim();
        if (name && name !== initial) onSubmit(name);
        else onCancel();
      }}
    >
      <input
        ref={input}
        aria-label={label}
        value={value}
        onChange={(event) => {
          setValue(event.target.value);
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") onCancel();
        }}
        onBlur={onCancel}
      />
    </form>
  );
}
