# Helper: decode a base64 QR PNG from stdin (used by Playwright UI tests)
import sys, base64, io
import zxingcpp
from PIL import Image
res = zxingcpp.read_barcodes(Image.open(io.BytesIO(base64.b64decode(sys.stdin.read()))))
print(res[0].text if res else "UNDECODABLE")
