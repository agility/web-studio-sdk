import { TFrameEventArgs } from "./frameEvents"
import { getGuid } from "./getGuid"
import { getParentTargetOrigins } from "./allowedOrigins"

export type TFrameEvents =
  | "ready"
  | "navigation"
  | "edit-component"
  | "edit-field"
  | "sdk-scroll"
  | "sdk-window-resize"
  | "sdk-refresh"
  | "set-comment-coords"
  | "comment-dictionary-updated"
  | "decorator-map-updated"
  | "set-comment-coords-on-drag-end"
  | "field-input"

export const invokeFrameEvent = (
  messageType: TFrameEvents,
  arg: TFrameEventArgs
) => {
  const agilityGuid = getGuid(`invoke frame event`)

  const message = {
    source: "agility-preview-center",
    guid: agilityGuid,
    messageType,
    arg,
  }

  //send a message to the parent window, addressed to Content Manager only (see allowedOrigins.ts)
  getParentTargetOrigins().forEach((targetOrigin) => {
    window.parent.postMessage(message, targetOrigin)
  })
}
