import { dispatchFieldInputEvent } from "./frameEvents"

/**
 * In-page (click-to-edit) editing of plain-text fields.
 *
 * Off until Content Manager turns it on in its "ready" reply (`features.inlineEdit`), so a
 * site that upgrades the SDK never gets editable text in front of a Content Manager that
 * can't save it. Rich-text (`data-agility-html`) and fields holding markup (links, images)
 * keep the sidebar-only behaviour.
 */
let inlineEditEnabled = false

export const setInlineEditEnabled = (enabled: boolean) => {
  inlineEditEnabled = enabled
}

export const isInlineEditEnabled = () => inlineEditEnabled

// read a field's current text, ignoring the injected edit button
const readFieldText = (field: Element): string => {
  const clone = field.cloneNode(true) as HTMLElement
  clone.querySelectorAll(".agility-field-edit").forEach((b) => b.remove())
  return (clone.textContent ?? "").trim()
}

// only plain text: no child elements apart from our own edit button
const isPlainTextField = (field: Element) =>
  !field.hasAttribute("data-agility-html") &&
  Array.from(field.children).every((child) => child.classList.contains("agility-field-edit"))

const debounce = <T extends (...args: any[]) => void>(fn: T, ms: number) => {
  let timer: ReturnType<typeof setTimeout> | undefined
  return (...args: Parameters<T>) => {
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => fn(...args), ms)
  }
}

/**
 * Make a plain-text field editable in place. Typing streams the new value to Content
 * Manager in a `field-input` event; Content Manager writes it into the open item's form,
 * the same way the sidebar text box does, and the user saves it from there.
 */
export const enableInlineEdit = (
  field: Element,
  contentID: number,
  fieldName: string,
  pageID: number,
  isNestedListItem: boolean
) => {
  if (!inlineEditEnabled || !isPlainTextField(field)) return
  if (field.classList.contains("agility-inline-edit")) return

  field.classList.add("agility-inline-edit")
  const el = field as HTMLElement
  el.contentEditable = "true"
  el.spellcheck = false

  // the injected edit button must not become editable content
  field
    .querySelectorAll(".agility-field-edit")
    .forEach((b) => ((b as HTMLElement).contentEditable = "false"))

  // A triple-click selects into the injected edit button, which isn't editable; typing then
  // deletes the text but can't insert any, and the field ends up empty. Keep the selection
  // on the text, before the button.
  const keepSelectionOffButton = () => {
    const selection = window.getSelection()
    if (!selection || selection.rangeCount === 0) return
    const range = selection.getRangeAt(0)
    const button = field.querySelector(".agility-field-edit")
    if (!button || !field.contains(range.commonAncestorContainer)) return
    if (!range.intersectsNode(button)) return
    const clamped = range.cloneRange()
    if (button.contains(range.startContainer)) clamped.setStartBefore(button)
    clamped.setEndBefore(button)
    selection.removeAllRanges()
    selection.addRange(clamped)
  }

  // select-all would also take in the button, so select just the field's text
  const selectFieldText = () => {
    const selection = window.getSelection()
    if (!selection) return
    const range = document.createRange()
    range.selectNodeContents(field)
    const button = field.querySelector(".agility-field-edit")
    if (button) range.setEndBefore(button)
    selection.removeAllRanges()
    selection.addRange(range)
  }

  const send = () =>
    dispatchFieldInputEvent({
      contentID,
      fieldName,
      value: readFieldText(field),
      pageID,
      isNestedListItem,
    })
  const sendUpdate = debounce(send, 300)

  // a click in the field edits it; it mustn't follow a link or reach the site's own handlers
  el.addEventListener("click", (e) => e.stopPropagation())
  el.addEventListener("focus", () => field.classList.add("agility-inline-editing"))
  el.addEventListener("blur", () => {
    field.classList.remove("agility-inline-editing")
    // flush the final value straight away
    send()
  })
  el.addEventListener("mouseup", keepSelectionOffButton)
  el.addEventListener("keyup", keepSelectionOffButton)
  el.addEventListener("input", () => sendUpdate())
  el.addEventListener("keydown", (e: KeyboardEvent) => {
    // keep text fields on one line: Enter commits, Escape leaves the field
    if (e.key === "Enter" || e.key === "Escape") {
      e.preventDefault()
      el.blur()
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "a") {
      e.preventDefault()
      selectFieldText()
    }
    // don't let typing trigger the site's own keyboard shortcuts
    e.stopPropagation()
  })
  // paste as plain text, so no markup from the clipboard lands in the field
  el.addEventListener("paste", (e: ClipboardEvent) => {
    e.preventDefault()
    const text = e.clipboardData?.getData("text/plain") ?? ""
    document.execCommand("insertText", false, text.replace(/\s*\n\s*/g, " "))
  })
}
