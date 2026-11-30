import sys
from playwright.sync_api import sync_playwright

URL = "http://127.0.0.1:8765/index.html"
OUT = "work/pickle-office/tools/"

with sync_playwright() as p:
    b = p.chromium.launch(args=["--no-sandbox", "--force-color-profile=srgb"])
    pg = b.new_page(viewport={"width": 1440, "height": 900}, device_scale_factor=1.5)
    pg.goto(URL, wait_until="networkidle")
    pg.wait_for_timeout(1500)
    pg.screenshot(path=OUT + "shot-desktop.png")

    # modal: 업무 탭
    pg.click('.seat[data-id="pickle"]')
    pg.wait_for_timeout(700)
    pg.screenshot(path=OUT + "shot-modal-work.png")

    # modal: 공유 메모 탭
    pg.click('.tab[data-tab="feed"]')
    pg.wait_for_timeout(500)
    pg.screenshot(path=OUT + "shot-modal-feed.png")

    # modal: 연결 탭
    pg.click('.tab[data-tab="connect"]')
    pg.wait_for_timeout(500)
    pg.screenshot(path=OUT + "shot-modal-connect.png")

    pg.keyboard.press("Escape")
    pg.wait_for_timeout(300)

    # mobile
    m = b.new_page(viewport={"width": 390, "height": 844}, device_scale_factor=2, is_mobile=True,
                   has_touch=True, user_agent="Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148")
    m.goto(URL, wait_until="networkidle")
    m.wait_for_timeout(1200)
    m.screenshot(path=OUT + "shot-mobile.png", full_page=True)
    b.close()
print("done")
