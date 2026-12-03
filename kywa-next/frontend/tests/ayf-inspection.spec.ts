import { test, expect } from "@playwright/test";

test("AYF inspection type survives review and filters both manager tabs", async ({ page }, info) => {
  test.skip(process.env.ORGANIZATION_ID !== "ayf");
  await page.goto("/");
  const routine = page.getByRole("radio", {name:"상시 안전점검"});
  const monitoring = page.getByRole("radio", {name:"안전보건모니터링"});
  await expect(routine).toBeChecked();
  const place = info.project.name + " 가상 복도";
  await page.getByLabel("어떤 위험이 있나요?", {exact:false}).fill("복도에서 걸려 넘어질 위험");
  await page.getByRole("button", {name:"AYF AI 위험요인 분석 시작"}).click();
  await expect(page.locator(".evaluation-row").first()).toBeVisible();
  await expect(page.getByRole("dialog")).toBeHidden();
  await monitoring.check();
  await page.locator(".evaluation-row").first().getByLabel("장소",{exact:true}).fill(place);
  await page.getByRole("button",{name:"AYF AI 안전센터로 데이터 전송"}).click();
  await expect(routine).toBeChecked();
  await expect(page.getByRole("dialog")).toBeHidden();
  await page.getByRole("button",{name:"개선조치 · 재평가",exact:true}).click();
  await page.getByRole("button",{name:"관리자로 체험하기",exact:true}).click();
  const filter=page.getByRole("combobox",{name:"점검 구분",exact:true});
  await filter.selectOption("안전보건모니터링");
  const card=page.locator(".record-item").filter({hasText:place});
  await expect(card).toHaveCount(1);
  await card.click();
  await expect(page.locator(".selected-context-title")).toContainText("안전보건모니터링");
  await page.getByRole("button",{name:"결과보고서",exact:true}).click();
  await expect(filter).toHaveValue("안전보건모니터링");
  const row=page.locator(".table-panel tbody tr").filter({hasText:place});
  await expect(row).toContainText("안전보건모니터링");
  await filter.selectOption("상시 안전점검");
  await expect(row).toHaveCount(0);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy();
});

test("AYF keeps inspection type between facility and evidence at every width", async ({ page }, info) => {
  test.skip(process.env.ORGANIZATION_ID !== "ayf" || info.project.name !== "desktop");
  await page.goto("/");
  const facility = page.getByRole("combobox", { name: "시설", exact: true });
  const group = page.getByRole("group", { name: "점검 구분 필수" });
  const photo = page.locator(".input-panel .photo-input");
  const photoLabel = page.locator(".input-panel label").filter({hasText: /^현장 사진/});
  const description = page.locator(".input-panel .description-label");
  const routine = group.getByRole("radio", { name: "상시 안전점검" });
  await expect(routine).toBeChecked();
  for (const [width, height] of [[2520,1080], [1920,1008], [1440,900], [1001,880], [1000,880], [960,1008], [390,844]]) {
    await test.step(`${width} × ${height}`, async () => {
      await page.setViewportSize({width, height});
      const [site, kind, label, image, text] = await Promise.all(
        [facility, group, photoLabel, photo, description].map(el => el.boundingBox()));
      if (!site || !kind || !label || !image || !text) throw new Error("현장 정보가 표시되지 않았습니다.");
      expect(kind.y).toBeGreaterThanOrEqual(site.y + site.height - 1);
      expect(Math.abs(kind.x - site.x)).toBeLessThanOrEqual(1);
      expect(Math.abs(kind.width - site.width)).toBeLessThanOrEqual(1);
      expect(label.y).toBeGreaterThanOrEqual(kind.y + kind.height - 1);
      if (width > 1000) {
        expect(Math.abs(label.y - text.y)).toBeLessThanOrEqual(1);
        expect(text.x).toBeGreaterThanOrEqual(image.x + image.width - 1);
      } else {
        expect(text.y).toBeGreaterThanOrEqual(image.y + image.height - 1);
      }
    });
  }
});
