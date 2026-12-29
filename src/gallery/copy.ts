// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false // Unavailable on insecure origins or when permission is denied.
  }
}
