CREATE TABLE "web_widget" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"public_key" text NOT NULL,
	"allowed_origins" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"greeting_en" text,
	"greeting_es" text,
	"ask_contact" text DEFAULT 'optional' NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "web_widget" ADD CONSTRAINT "web_widget_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "web_widget_org_uq" ON "web_widget" USING btree ("organization_id");--> statement-breakpoint
CREATE UNIQUE INDEX "web_widget_public_key_uq" ON "web_widget" USING btree ("public_key");