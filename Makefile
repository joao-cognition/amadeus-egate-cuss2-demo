.PHONY: demo install build test scenarios scenarios-cuss2 typecheck pi-deploy pi-smoke-mock clean

node_modules: package-lock.json
	npm ci
	@touch node_modules

install: node_modules

twin/dist/index.html: node_modules $(shell find twin -path twin/dist -prune -o -type f -print)
	npm run twin:build

build: twin/dist/index.html

## Emulator + gate app + digital twin on http://localhost:7800
demo: build
	npm run demo

typecheck: node_modules
	npm run typecheck

test: node_modules
	npm test

## Scenario suite against the emulator (legacy SkyDev agent)
scenarios: node_modules
	npm run scenarios -- --platform skydev

## Scenario suite with the gate on CUSS 2 (pending SKY-101 on main)
scenarios-cuss2: node_modules
	npm run scenarios -- --platform cuss2

## Deploy the CUSS 2 platform to a Raspberry Pi: make pi-deploy PI_HOST=pi@egate.local
pi-deploy:
	./scripts/pi/deploy.sh

pi-smoke-mock: node_modules
	RPI_MOCK=1 npm run pi:smoke -- --mock

clean:
	rm -rf twin/dist artifacts
