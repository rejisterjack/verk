"use client";

/**
 * HeroUI form controls behind a client boundary.
 *
 * The `@heroui/react` barrel is not importable from a Server Component (it pulls in
 * `client-only`), so pages without a "use client" banner import these from here instead.
 * Only serializable props (name, defaultValue, variant…) may be passed from a server file.
 */
export {
  Button,
  Checkbox,
  Input,
  Label,
  TextArea,
  TextField,
} from "@heroui/react";
