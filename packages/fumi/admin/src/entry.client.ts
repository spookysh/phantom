import { Router } from "@effect/ui"
import { BrowserHost, BrowserRouter } from "@effect/ui/html"
import { Effect, Layer } from "effect"
import { App } from "~/App"
import { AdminRoute } from "~/routes"

const container = document.getElementById("app")
if (container) {
  const routerLayer = BrowserRouter.layer({ routes: AdminRoute })
  const mount = BrowserHost.mount(App, Router.props(AdminRoute), container).pipe(
    Layer.provide(routerLayer)
  )
  Effect.runFork(Layer.launch(mount))
}
