/**
 * A picture a reply generated (the `generate_image` tool), as its card hands
 * it to the host — see {@link WidgetConfig.generatedImageActions} and
 * {@link WidgetConfig.onDownloadGeneratedImage}.
 */
export interface GeneratedImage {
  /**
   * The file name the card shows: the stored attachment's title when it is
   * a file name, else a localized "Generated image" with the picture's
   * extension.
   */
  name: string;
  /** The picture as an `<img>` source: a `data:` URL. */
  src: string;
  /** Id of the attachment the picture is stored under, once persisted. */
  ref?: string;
  /**
   * The stored attachment's `path`, when the host's storage gives one —
   * DocSpace answers `${entryId}/${title}`, the portal file the picture was
   * saved as.
   */
  path?: string;
  /** The tool call that produced the picture. */
  toolName: string;
  toolCallId?: string;
}

/**
 * A button in the footer of a generated image's card, after the built-in
 * Download — such as "Save to room…", which copies the file elsewhere.
 */
export interface GeneratedImageAction {
  id: string;
  /** The button's text. */
  label: string;
  onClick: (image: GeneratedImage) => void | Promise<void>;
  /** Leaves the button out for an image it returns `false` for. */
  isVisible?: (image: GeneratedImage) => boolean;
}
