"""Insert the demo video and its public link into the final presentation.

Usage:
    python add_demo_video.py --video demo.mp4 --poster poster.png --link URL \
        [--deck Final_Presentation.pptx] [--out Final_Presentation.pptx]

The deck must contain a shape named ``demo-video-placeholder`` (replaced by the
movie at the same position and size) and a text box named ``demo-link`` whose
text contains ``DEMO_LINK_PLACEHOLDER`` (replaced by a clickable link).
Requires python-pptx.
"""

import argparse
import sys
from pathlib import Path

from pptx import Presentation

PLACEHOLDER_NAME = "demo-video-placeholder"
LINK_NAME = "demo-link"
LINK_TOKEN = "DEMO_LINK_PLACEHOLDER"


def find_shape(prs, name):
    for slide in prs.slides:
        for shape in slide.shapes:
            if shape.name == name:
                return slide, shape
    return None, None


def main() -> int:
    here = Path(__file__).resolve().parent
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--video", required=True, type=Path)
    ap.add_argument("--poster", required=True, type=Path, help="PNG/JPG shown before the video plays")
    ap.add_argument("--link", required=True, help="public URL of the demo video")
    ap.add_argument("--deck", type=Path, default=here / "Final_Presentation.pptx")
    ap.add_argument("--out", type=Path, help="output path (default: overwrite --deck)")
    args = ap.parse_args()

    prs = Presentation(str(args.deck))

    slide, ph = find_shape(prs, PLACEHOLDER_NAME)
    if ph is None:
        sys.exit(f"no shape named {PLACEHOLDER_NAME!r}; was the video already inserted?")
    left, top, width, height = ph.left, ph.top, ph.width, ph.height
    ph._element.getparent().remove(ph._element)
    movie = slide.shapes.add_movie(
        str(args.video), left, top, width, height,
        poster_frame_image=str(args.poster), mime_type="video/mp4",
    )
    movie.name = "demo-video"

    _, link_box = find_shape(prs, LINK_NAME)
    if link_box is None:
        sys.exit(f"no shape named {LINK_NAME!r}")
    replaced = False
    for para in link_box.text_frame.paragraphs:
        for run in para.runs:
            if LINK_TOKEN in run.text:
                run.text = run.text.replace(LINK_TOKEN, args.link)
                run.hyperlink.address = args.link
                replaced = True
    if not replaced:
        sys.exit(f"{LINK_TOKEN!r} not found in {LINK_NAME!r}")

    out = args.out or args.deck
    prs.save(str(out))
    print(f"wrote {out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
