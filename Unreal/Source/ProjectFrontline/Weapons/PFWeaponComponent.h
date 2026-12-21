// PROJECT FRONTLINE - authoritative weapon component.
//
// Design rules carried over from the web prototype:
//   * the client only sends intent (press/release, reload, equip slot),
//   * the server owns ammo, reload timing, fire-rate and the actual trace,
//   * spread and recoil are server-rolled so a modified client cannot laser,
//   * visuals come from one multicast per confirmed shot, so every client sees
//     the same tracer and the same impact.

#pragma once

#include "CoreMinimal.h"
#include "Components/SceneComponent.h"
#include "Core/PFTypes.h"
#include "PFWeaponComponent.generated.h"

class UPFWeaponDataAsset;
class APFCharacter;

DECLARE_DYNAMIC_MULTICAST_DELEGATE_TwoParams(FPFOnAmmoChanged, int32, MagazineAmmo, int32, ReserveAmmo);

UCLASS(ClassGroup = (Frontline), meta = (BlueprintSpawnableComponent))
class PROJECTFRONTLINE_API UPFWeaponComponent : public USceneComponent
{
	GENERATED_BODY()

public:
	UPFWeaponComponent();

	virtual void BeginPlay() override;
	virtual void EndPlay(const EEndPlayReason::Type EndPlayReason) override;
	virtual void GetLifetimeReplicatedProps(TArray<FLifetimeProperty>& OutLifetimeProps) const override;

	/* --------------------------------- setup ------------------------------- */
	UPROPERTY(EditDefaultsOnly, BlueprintReadOnly, Category = "Weapon")
	TArray<TObjectPtr<UPFWeaponDataAsset>> DefaultLoadout;

	UPROPERTY(EditDefaultsOnly, BlueprintReadOnly, Category = "Weapon")
	FName MuzzleSocketName = TEXT("Muzzle");

	UPROPERTY(EditDefaultsOnly, BlueprintReadOnly, Category = "Weapon")
	float TraceDistance = 30000.f;

	/* ---------------------------------- API -------------------------------- */
	UFUNCTION(BlueprintCallable, Category = "Weapon")
	void StartFire();

	UFUNCTION(BlueprintCallable, Category = "Weapon")
	void StopFire();

	UFUNCTION(BlueprintCallable, Category = "Weapon")
	void Reload();

	UFUNCTION(BlueprintCallable, Category = "Weapon")
	void EquipSlot(int32 Slot);

	UFUNCTION(BlueprintPure, Category = "Weapon")
	UPFWeaponDataAsset* GetCurrentWeapon() const;

	UFUNCTION(BlueprintPure, Category = "Weapon")
	int32 GetMagazineAmmo() const;

	UFUNCTION(BlueprintPure, Category = "Weapon")
	int32 GetReserveAmmo() const;

	UFUNCTION(BlueprintPure, Category = "Weapon")
	bool IsReloading() const { return bReloading; }

	UFUNCTION(BlueprintPure, Category = "Weapon")
	int32 GetCurrentSlot() const { return CurrentSlot; }

	UFUNCTION(BlueprintPure, Category = "Weapon")
	float GetReloadProgress() const;

	/** Applies camera recoil on the owning client only. */
	UFUNCTION(BlueprintImplementableEvent, Category = "Weapon")
	void OnRecoil(const FPFRecoilStep& Step, bool bAiming);

	/** Local-only FX: muzzle flash, shell ejection, fire sound. */
	UFUNCTION(BlueprintImplementableEvent, Category = "Weapon")
	void OnLocalShotFX(bool bAiming);

	UPROPERTY(BlueprintAssignable, Category = "Weapon")
	FPFOnAmmoChanged OnAmmoChanged;

protected:
	/* ------------------------------- server -------------------------------- */
	UFUNCTION(Server, Reliable)
	void ServerStartFire();

	UFUNCTION(Server, Reliable)
	void ServerStopFire();

	UFUNCTION(Server, Reliable)
	void ServerReload();

	UFUNCTION(Server, Reliable)
	void ServerEquipSlot(int32 Slot);

	void FireOnce();
	void AutoFireTick();

	UFUNCTION(NetMulticast, Unreliable)
	void MulticastShotFX(
		const FVector_NetQuantize& TraceStart,
		const FVector_NetQuantize& ImpactPoint,
		const FVector_NetQuantizeNormal& ImpactNormal,
		EPFHitZone Zone,
		bool bLethal,
		FPFRecoilStep RecoilStep);

	UFUNCTION()
	void OnRep_WeaponState();

	void FinishReload();

	APFCharacter* GetOwnerCharacter() const;
	FVector GetTraceStart(FVector& OutDirection) const;
	EPFHitZone ZoneFromHit(const FHitResult& Hit, const AActor* HitActor) const;
	float CurrentSpreadDegrees() const;

protected:
	/* ------------------------------- state --------------------------------- */
	UPROPERTY(ReplicatedUsing = OnRep_WeaponState, BlueprintReadOnly, Category = "Weapon")
	int32 CurrentSlot = 0;

	UPROPERTY(ReplicatedUsing = OnRep_WeaponState, BlueprintReadOnly, Category = "Weapon")
	TArray<int32> MagazineAmmo;

	UPROPERTY(ReplicatedUsing = OnRep_WeaponState, BlueprintReadOnly, Category = "Weapon")
	TArray<int32> ReserveAmmo;

	UPROPERTY(ReplicatedUsing = OnRep_WeaponState, BlueprintReadOnly, Category = "Weapon")
	bool bReloading = false;

	UPROPERTY(Replicated)
	float ReloadStartServerTime = 0.f;

	UPROPERTY(Replicated)
	float ReloadEndServerTime = 0.f;

	/* ------------------------------ local state ---------------------------- */
	bool bTriggerHeld = false;
	int32 BloomShots = 0;
	int32 ShotIndex = 0;
	float NextFireServerTime = 0.f;
	FTimerHandle ReloadTimer;
	FTimerHandle AutoFireTimer;
};
